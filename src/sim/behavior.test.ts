import { describe, expect, it } from 'vitest';
import { type BehaviorName, minSecFor, SCORED_BEHAVIORS } from './behaviors';
import { forwardOf } from './locomotion';
import { scriptedPointer } from './testing';
import { vec3 } from './vec3';
import { createWorld, type SimInput, stepWorld, type World } from './world';

const DT = 0.1;
const NO_POINTER: SimInput = { pointer: null, pointerTravel: 0 };
const SEEDS = [1, 2, 3, 4, 5, 6];

function settle(world: World, seconds = 5): void {
  for (let i = 0; i < seconds / DT; i++) stepWorld(world, DT, NO_POINTER);
}

/** Puts the fish at rest at (x, y, z) facing `yaw`. */
function place(world: World, x: number, y: number, z: number, yaw: number): void {
  const b = world.fish.body;
  b.position.x = x;
  b.position.y = y;
  b.position.z = z;
  b.velocity.x = 0;
  b.velocity.y = 0;
  b.velocity.z = 0;
  b.yaw = yaw;
  b.yawRate = 0;
  b.pitch = 0;
  b.pitchRate = 0;
}

/** Angle (rad) between the fish's forward and the direction to `point`. */
function angleTo(world: World, point: { x: number; y: number; z: number }): number {
  const { position: p, yaw, pitch } = world.fish.body;
  const f = forwardOf(yaw, pitch, vec3());
  const dx = point.x - p.x;
  const dy = point.y - p.y;
  const dz = point.z - p.z;
  const length = Math.hypot(dx, dy, dz);
  return Math.acos(Math.min(1, (f.x * dx + f.y * dy + f.z * dz) / length));
}

describe('decision', () => {
  it('keeps every score in [0, 1] and the chances summing to one', () => {
    const world = createWorld(3);
    const pointer = scriptedPointer(world.bounds);
    for (let i = 0; i < 3000; i++) {
      const t = i * DT;
      stepWorld(
        world,
        DT,
        i % 600 < 300 ? pointer.moveTo(Math.sin(t), Math.cos(t * 0.7) * 0.5) : NO_POINTER,
      );
      const { scores, chances } = world.fish.brain;
      let sum = 0;
      for (const name of SCORED_BEHAVIORS) {
        expect(scores[name]).toBeGreaterThanOrEqual(0);
        expect(scores[name]).toBeLessThanOrEqual(1);
        sum += chances[name];
      }
      expect(sum).toBeCloseTo(1, 9);
    }
  });

  it('left alone, never picks a behavior that needs the pointer, and does not dither', () => {
    const needsPointer: BehaviorName[] = ['watch', 'investigate', 'wary', 'startle'];
    for (const seed of SEEDS) {
      const world = createWorld(seed);
      let previous = world.fish.behavior.name;
      let since = 0;
      let switches = 0;
      for (let i = 0; i < 6000; i++) {
        stepWorld(world, DT, NO_POINTER);
        const { behavior, brain } = world.fish;
        expect(needsPointer).not.toContain(behavior.name);
        since += DT;
        if (behavior.name !== previous || behavior.elapsed < since - DT / 2) {
          const reason = brain.log[0]?.reason;
          // Interrupted by a better score only once the minimum time had passed.
          if (reason === 'better') expect(since).toBeGreaterThanOrEqual(minSecFor(previous));
          switches++;
          since = behavior.elapsed;
          previous = behavior.name;
        }
      }
      expect(switches / 10).toBeLessThan(12);
    }
  });

  it('replays exactly for the same seed and pointer script', () => {
    const play = () => {
      const world = createWorld(42);
      const pointer = scriptedPointer(world.bounds);
      for (let i = 0; i < 2000; i++) {
        const t = i * DT;
        stepWorld(world, DT, i % 500 < 250 ? pointer.moveTo(Math.sin(t * 3), 0) : pointer.leave());
      }
      return world.fish;
    };
    expect(play()).toEqual(play());
  });
});

describe('acceptance: a shake behind the fish startles it, and it turns to look', () => {
  for (const seed of SEEDS) {
    it(`seed ${seed}`, () => {
      const world = createWorld(seed);
      settle(world);
      // Facing the back glass, so the front glass (where the pointer lives) is behind it.
      place(world, 0, 0, 0.15, Math.PI / 2);
      const pointer = scriptedPointer(world.bounds);
      let startledAt = -1;
      let facedAt = -1;
      for (let i = 0; i < 100; i++) {
        const t = (i + 1) * DT;
        // About 1500 px/s back and forth on a 1080p screen.
        stepWorld(world, DT, i < 15 ? pointer.moveTo(i % 2 ? 0.15 : -0.15, 0) : pointer.hold());
        if (startledAt < 0 && world.fish.behavior.name === 'startle') {
          startledAt = t;
          expect(world.fish.perception.sense).not.toBe('seen');
        }
        if (startledAt >= 0 && facedAt < 0 && angleTo(world, pointer.position) < Math.PI / 6) {
          facedAt = t;
        }
      }
      expect(startledAt).toBeGreaterThan(0);
      expect(startledAt).toBeLessThanOrEqual(1);
      expect(facedAt).toBeGreaterThan(0);
      expect(facedAt - startledAt).toBeLessThanOrEqual(5);
    });
  }
});

describe('acceptance: when the pointer leaves, the fish goes to look where it last saw it', () => {
  for (const seed of SEEDS) {
    it(`seed ${seed}`, () => {
      const world = createWorld(seed);
      settle(world);
      place(world, 0, 0, 0, -Math.PI / 2);
      const pointer = scriptedPointer(world.bounds);
      // A slow pointer in front of the fish for six seconds, then gone (another monitor).
      for (let i = 0; i < 60; i++) {
        const t = i * DT;
        stepWorld(world, DT, pointer.moveTo(0.6 + Math.sin(t * 0.5) * 0.3, 0.2));
      }
      const last = vec3(pointer.position.x, pointer.position.y, pointer.position.z);
      let investigated = false;
      let closest = Number.POSITIVE_INFINITY;
      let forgotAt = -1;
      for (let i = 0; i < 400; i++) {
        stepWorld(world, DT, pointer.leave());
        const { behavior, body, perception } = world.fish;
        if (behavior.name === 'investigate') investigated = true;
        if (investigated) {
          const d = Math.hypot(
            body.position.x - last.x,
            body.position.y - last.y,
            body.position.z - last.z,
          );
          closest = Math.min(closest, d / world.tuning.bodyLength);
          if (forgotAt < 0 && perception.lastKnownConfidence === 0) forgotAt = i * DT;
        }
        if (i === 100) expect(investigated).toBe(true);
      }
      expect(closest).toBeLessThan(2);
      expect(forgotAt).toBeGreaterThan(0);
      expect(world.fish.behavior.name).not.toBe('investigate');
    });
  }
});

describe('the pointer gets boring', () => {
  it('watches a pointer that never stops for 15-30 s, then mostly leaves it alone for a while', () => {
    for (const seed of SEEDS) {
      const world = createWorld(seed);
      settle(world);
      const pointer = scriptedPointer(world.bounds);
      let boutStart = -1;
      let boutEnd = -1;
      let watchedAfter = 0;
      for (let i = 0; i < 1200; i++) {
        const t = i * DT;
        stepWorld(world, DT, pointer.moveTo(Math.sin(t * 0.3) * 1.2, Math.sin(t * 0.17) * 0.6));
        const watching = world.fish.behavior.name === 'watch';
        if (watching && boutStart < 0) boutStart = t;
        if (!watching && boutStart >= 0 && boutEnd < 0) boutEnd = t;
        if (watching && boutEnd >= 0 && t < boutEnd + 40) watchedAfter += DT;
      }
      expect(boutStart).toBeGreaterThanOrEqual(0);
      expect(boutStart).toBeLessThan(10);
      expect(boutEnd - boutStart).toBeGreaterThan(12);
      expect(boutEnd - boutStart).toBeLessThan(32);
      // At most a passing glance in the next 40 s.
      expect(watchedAfter).toBeLessThan(5);
    }
  });
});

describe('startle', () => {
  it('does not fire again and again while the pointer keeps thrashing', () => {
    for (const seed of SEEDS) {
      const world = createWorld(seed);
      settle(world);
      place(world, 0, 0, 0.1, Math.PI / 2);
      const pointer = scriptedPointer(world.bounds);
      let startles = 0;
      let previous = world.fish.behavior.name;
      for (let i = 0; i < 100; i++) {
        const { x } = world.fish.body.position;
        // Fast, erratic motion right next to wherever the fish is.
        stepWorld(world, DT, pointer.moveTo(x + (i % 2 ? 0.25 : -0.25), 0));
        const name = world.fish.behavior.name;
        if (name === 'startle' && previous !== 'startle') startles++;
        previous = name;
      }
      expect(startles).toBeGreaterThan(0);
      expect(startles).toBeLessThanOrEqual(3);
    }
  });
});

describe('watching keeps its distance', () => {
  it('settles about 1.5 BL from a gentle pointer and backs off from a rough one', () => {
    for (const seed of SEEDS) {
      const world = createWorld(seed);
      settle(world);
      place(world, 0, 0, -0.1, -Math.PI / 2);
      const pointer = scriptedPointer(world.bounds);
      const bl = world.tuning.bodyLength;
      const distance = () =>
        Math.hypot(
          world.fish.body.position.x - pointer.position.x,
          world.fish.body.position.y - pointer.position.y,
          world.fish.body.position.z - pointer.position.z,
        ) / bl;
      let gentle = 0;
      let samples = 0;
      for (let i = 0; i < 100; i++) {
        stepWorld(world, DT, pointer.moveTo(Math.sin(i * 0.2) * 0.15, 0));
        if (i >= 60 && world.fish.behavior.name === 'watch') {
          gentle += distance();
          samples++;
        }
      }
      expect(samples).toBeGreaterThan(20);
      gentle /= samples;
      expect(gentle).toBeGreaterThan(0.9);
      expect(gentle).toBeLessThan(2.2);

      // Rough but not quite startling: it drifts back.
      let rough = 0;
      for (let i = 0; i < 30; i++) {
        stepWorld(world, DT, pointer.moveTo(i % 2 ? 0.1 : -0.1, 0));
        rough = distance();
      }
      expect(rough).toBeGreaterThan(gentle);
    }
  });
});

describe('waving at a fish that is watching', () => {
  // Watching from deep in the tank, about 3 BL from the glass: too far for the lateral line.
  const cases = [
    // Already against the back glass: nowhere to back off to, but it must stop watching.
    {
      name: 'from the back of the tank, moderate waving (~1500 px/s)',
      z: -0.3,
      swing: 0.14,
      backsOff: false,
    },
    { name: 'from close by, vigorous waving (~2000 px/s)', z: -0.1, swing: 0.18, backsOff: true },
  ];
  for (const c of cases) {
    it(`scares it off instead of keeping its attention: ${c.name}`, () => {
      for (const seed of SEEDS) {
        const world = createWorld(seed);
        settle(world);
        place(world, 0, 0, c.z, -Math.PI / 2);
        const pointer = scriptedPointer(world.bounds);
        const bl = world.tuning.bodyLength;
        const distance = () =>
          Math.hypot(
            world.fish.body.position.x - pointer.position.x,
            world.fish.body.position.y - pointer.position.y,
            world.fish.body.position.z - pointer.position.z,
          ) / bl;
        // Hold the fish where it is while it gets interested: a pointer it is happy to watch.
        for (let i = 0; i < 60; i++) {
          stepWorld(world, DT, pointer.moveTo(Math.sin(i * 0.2) * 0.15, 0));
          place(world, 0, 0, c.z, -Math.PI / 2);
        }
        expect(world.fish.behavior.name).toBe('watch');
        const before = distance();

        let reactedAt = -1;
        let watchedLate = 0;
        for (let i = 0; i < 50; i++) {
          stepWorld(world, DT, pointer.moveTo(i % 2 ? c.swing : -c.swing, 0.05));
          const name = world.fish.behavior.name;
          if (reactedAt < 0 && (name === 'startle' || name === 'wary')) reactedAt = (i + 1) * DT;
          if (i >= 25 && name === 'watch') watchedLate += DT;
        }
        expect(reactedAt).toBeGreaterThan(0);
        expect(reactedAt).toBeLessThanOrEqual(2.5);
        expect(watchedLate).toBe(0);
        if (c.backsOff) expect(distance()).toBeGreaterThan(before);
      }
    });
  }
});

describe('investigating a corner', () => {
  it('swims there nearly level and finishes in reasonable time', () => {
    for (const seed of SEEDS) {
      const world = createWorld(seed);
      settle(world);
      place(world, 0, -0.3, 0, -Math.PI / 2);
      const pointer = scriptedPointer(world.bounds);
      const { halfWidth, halfHeight } = world.bounds;
      // The pointer ends up in the top right corner of the glass, then leaves.
      for (let i = 0; i < 40; i++) {
        stepWorld(world, DT, pointer.moveTo(halfWidth * (0.7 + i * 0.0075), halfHeight * 0.8));
      }
      let investigating = 0;
      let maxPitch = 0;
      let finished = false;
      for (let i = 0; i < 400; i++) {
        stepWorld(world, DT, pointer.leave());
        const { behavior, body } = world.fish;
        if (behavior.name === 'investigate') {
          investigating += DT;
          maxPitch = Math.max(maxPitch, Math.abs(body.pitch));
        } else if (investigating > 0) {
          finished = true;
          break;
        }
      }
      expect(investigating).toBeGreaterThan(0);
      expect(finished).toBe(true);
      expect(investigating).toBeLessThan(18);
      expect(maxPitch).toBeLessThan(0.25);
    }
  });
});
