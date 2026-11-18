import { describe, expect, it } from 'vitest';
import type { BehaviorName } from './behaviors';
import { obstacleRadius } from './decor';
import { PELLET_CAPACITY, SETTLED_SEC } from './food';
import { isAsleep, PERCH_SETTLED } from './habits';
import { createRng } from './rng';
import { scriptedPointer } from './testing';
import { vec3 } from './vec3';
import { createWorld, DEFAULT_CLOCK_SEC, type SimInput, stepWorld, type World } from './world';

const DT = 0.1;
const HOUR = 3600;
const NO_POINTER: SimInput = { pointer: null, pointerTravel: 0 };
/** 2026-10-21 at local midnight. */
const MIDNIGHT = DEFAULT_CLOCK_SEC - 10 * HOUR;

function run(world: World, seconds: number, input: SimInput = NO_POINTER): void {
  for (let i = 0; i < Math.round(seconds / DT); i++) stepWorld(world, DT, input);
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

/** A click on the front glass at (x, y); above the water line it feeds. */
function click(world: World, x: number, y: number): SimInput {
  return { ...NO_POINTER, clicks: [vec3(x, y, world.bounds.halfDepth)] };
}

function feedAt(world: World, x: number): SimInput {
  return click(world, x, world.bounds.halfHeight + 0.05);
}

describe('a whole day, fast-forwarded', () => {
  interface Day {
    /** Minutes per behavior, per hour of the day. */
    hours: Record<string, number>[];
    awakeBreaths: number[];
    asleepBreaths: number[];
    leafGaps: number[];
    leafLengths: number[];
    hungerStart: number;
    hungerEnd: number;
  }

  function live(seed: number): Day {
    const world = createWorld(seed, { clockSec: MIDNIGHT + 7 * HOUR });
    const day: Day = {
      hours: Array.from({ length: 24 }, () => ({})),
      awakeBreaths: [],
      asleepBreaths: [],
      leafGaps: [],
      leafLengths: [],
      hungerStart: world.fish.mind.hunger,
      hungerEnd: 0,
    };
    let previous: BehaviorName = world.fish.behavior.name;
    let lastBreath = -1;
    let wasAsleep = false;
    let onLeafSince = -1;
    let lastLeaf = -1;
    for (let i = 0; i < (24 * HOUR) / DT; i++) {
      stepWorld(world, DT, NO_POINTER);
      const { behavior } = world.fish;
      const hour = Math.floor((world.clockSec - MIDNIGHT) / HOUR) % 24;
      const minutes = day.hours[hour] as Record<string, number>;
      minutes[behavior.name] = (minutes[behavior.name] ?? 0) + DT / 60;
      if (behavior.name === 'surface' && previous !== 'surface') {
        // Gaps between breaths, counted only once a whole gap was spent awake or asleep.
        if (lastBreath >= 0) {
          const gap = (world.timeSec - lastBreath) / 60;
          (wasAsleep ? day.asleepBreaths : day.awakeBreaths).push(gap);
        }
        lastBreath = world.timeSec;
        wasAsleep = previous === 'sleep';
      }
      const onLeaf =
        behavior.name === 'rest' && behavior.spot >= 0 && behavior.stage === PERCH_SETTLED;
      if (onLeaf && onLeafSince < 0) {
        onLeafSince = world.timeSec;
        if (lastLeaf >= 0) day.leafGaps.push((world.timeSec - lastLeaf) / 60);
        lastLeaf = world.timeSec;
      } else if (!onLeaf && onLeafSince >= 0) {
        day.leafLengths.push((world.timeSec - onLeafSince) / 60);
        onLeafSince = -1;
      }
      previous = behavior.name;
    }
    day.hungerEnd = world.fish.mind.hunger;
    return day;
  }

  const mean = (values: number[]) => values.reduce((a, b) => a + b, 0) / values.length;
  const share = (day: Day, hours: number[], names: string[]) => {
    let picked = 0;
    let total = 0;
    for (const h of hours) {
      for (const [name, minutes] of Object.entries(day.hours[h] ?? {})) {
        total += minutes;
        if (names.includes(name)) picked += minutes;
      }
    }
    return picked / total;
  };
  const days = [1, 2].map(live);

  it('sleeps through the night and is awake all day', { timeout: 60_000 }, () => {
    for (const day of days) {
      expect(share(day, [23, 0, 1, 2, 3, 4, 5, 6], ['sleep'])).toBeGreaterThan(0.8);
      const daytime = [9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20];
      expect(share(day, daytime, ['sleep'])).toBeLessThan(0.05);
    }
  });

  it('keeps changing what it does through the day', () => {
    for (const day of days) {
      for (let h = 9; h <= 20; h++) {
        const kinds = Object.entries(day.hours[h] ?? {}).filter(([, m]) => m > 0.2);
        expect(kinds.length).toBeGreaterThanOrEqual(4);
      }
      // Brisk in the morning, lazier in the afternoon.
      const morning = [8, 9, 10];
      const afternoon = [14, 15, 16];
      expect(share(day, morning, ['explore', 'dash'])).toBeGreaterThan(
        share(day, afternoon, ['explore', 'dash']),
      );
      expect(share(day, afternoon, ['rest', 'hover'])).toBeGreaterThan(
        share(day, morning, ['rest', 'hover']),
      );
    }
  });

  it('comes up for air every few minutes awake, and every 20-30 minutes asleep', () => {
    for (const day of days) {
      expect(mean(day.awakeBreaths)).toBeGreaterThan(3);
      expect(mean(day.awakeBreaths)).toBeLessThan(6);
      expect(mean(day.asleepBreaths)).toBeGreaterThan(18);
      expect(mean(day.asleepBreaths)).toBeLessThan(30);
    }
  });

  it('lies on a leaf every 10-20 minutes by day, for 1-3 minutes', () => {
    for (const day of days) {
      expect(mean(day.leafGaps)).toBeGreaterThan(9);
      expect(mean(day.leafGaps)).toBeLessThan(20);
      expect(mean(day.leafLengths)).toBeGreaterThan(1);
      expect(mean(day.leafLengths)).toBeLessThan(3);
    }
  });

  it('gets hungry when nobody feeds it, up to a limit', () => {
    for (const day of days) {
      expect(day.hungerEnd).toBeGreaterThan(day.hungerStart);
      expect(day.hungerEnd).toBeLessThanOrEqual(1);
    }
  });
});

describe('feeding', () => {
  it('a hungry fish eats a pinch of pellets', () => {
    for (const seed of [1, 2, 3]) {
      const world = createWorld(seed);
      run(world, 3);
      place(world, 0, 0.2, 0.1, 0);
      world.fish.mind.hunger = 1;
      stepWorld(world, DT, feedAt(world, 0.3));
      expect(world.food.count).toBe(3);
      let eatenBy = -1;
      for (let i = 0; i < 600 && eatenBy < 0; i++) {
        stepWorld(world, DT, NO_POINTER);
        if (world.food.count === 0) eatenBy = i * DT;
      }
      expect(eatenBy).toBeGreaterThan(0);
      expect(eatenBy).toBeLessThan(60);
      expect(world.fish.mind.hunger).toBeLessThan(0.55);
    }
  });

  it('stops after five or six pellets and leaves the rest to sink and dissolve', () => {
    for (const seed of [1, 2, 3]) {
      const world = createWorld(seed);
      run(world, 3);
      place(world, 0, 0.2, 0.1, 0);
      world.fish.mind.hunger = 1;
      for (const x of [0.2, 0.4, 0.3]) stepWorld(world, DT, feedAt(world, x));
      expect(world.food.count).toBe(9);
      run(world, 120);
      const eaten = 9 - world.food.count;
      expect(eaten).toBeGreaterThanOrEqual(5);
      expect(eaten).toBeLessThanOrEqual(6);
      run(world, SETTLED_SEC + 60);
      expect(world.food.count).toBe(0);
    }
  });

  it('eats pellets it can see even when it is not hungry', () => {
    for (const seed of [1, 2, 3, 4, 5, 6]) {
      const world = createWorld(seed);
      run(world, 3);
      place(world, 0, 0.2, 0.1, 0);
      world.fish.mind.hunger = 0.02;
      stepWorld(world, DT, feedAt(world, 0.3));
      run(world, 30);
      expect(world.food.count).toBeLessThan(3);
    }
  });

  it('a slightly hungry fish eats the whole pinch, dropping what it was doing', () => {
    for (const seed of [1, 2, 3, 4, 5, 6]) {
      const world = createWorld(seed);
      run(world, 3);
      place(world, 0, 0.2, 0.1, 0);
      world.fish.mind.hunger = 0.3;
      stepWorld(world, DT, feedAt(world, 0.3));
      let goneFor = -1;
      for (let i = 0; i < 20 && goneFor < 0; i++) {
        stepWorld(world, DT, NO_POINTER);
        if (world.fish.behavior.name === 'eat') goneFor = i * DT;
      }
      expect(goneFor).toBeGreaterThanOrEqual(0);
      run(world, 60);
      expect(world.food.count).toBe(0);
    }
  });

  it('goes for pellets at once even when they land just as it starts something else', () => {
    const idle: BehaviorName[] = ['explore', 'hover', 'look', 'dash'];
    for (const seed of [1, 2, 3, 4, 5, 6]) {
      const world = createWorld(seed);
      run(world, 3);
      world.fish.mind.hunger = 0.3;
      // Wait for the moment a new idle behavior has just begun.
      for (let i = 0; i < 2000; i++) {
        const { name, elapsed } = world.fish.behavior;
        if (idle.includes(name) && elapsed > 0 && elapsed < 0.2) break;
        stepWorld(world, DT, NO_POINTER);
      }
      expect(world.fish.behavior.elapsed).toBeLessThan(0.2);
      stepWorld(world, DT, feedAt(world, world.fish.body.position.x));
      let goneFor = -1;
      for (let i = 0; i < 10 && goneFor < 0; i++) {
        stepWorld(world, DT, NO_POINTER);
        if (world.fish.behavior.name === 'eat') goneFor = i * DT;
      }
      expect(goneFor, `seed ${seed}`).toBeGreaterThanOrEqual(0);
    }
  });

  it('a stuffed fish swims over to look at pellets landing, but eats none', () => {
    for (const seed of [1, 2, 3, 4, 5, 6]) {
      const world = createWorld(seed);
      run(world, 3);
      // Well away from where the pinch lands, facing the other way.
      place(world, -0.6, 0.1, 0, Math.PI);
      world.fish.mind.hunger = 0.02;
      world.fish.mind.fullness = 1;
      stepWorld(world, DT, feedAt(world, 0.3));
      const pinch = world.food.pellets.find((pellet) => pellet.stage !== 'free');
      if (!pinch) throw new Error('no pellets');
      const bl = world.tuning.bodyLength;
      const gap = () => {
        const p = world.fish.body.position;
        const q = pinch.position;
        return Math.hypot(p.x - q.x, p.y - q.y, p.z - q.z) / bl;
      };
      const start = gap();
      let closest = start;
      let went = false;
      for (let i = 0; i < 200; i++) {
        stepWorld(world, DT, NO_POINTER);
        closest = Math.min(closest, gap());
        if (world.fish.behavior.name === 'eat') went = true;
      }
      expect(went).toBe(true);
      expect(closest).toBeLessThan(Math.min(start - 1.5, 2));
      run(world, 40);
      expect(world.food.count).toBe(3);
      expect(world.fish.behavior.name).not.toBe('eat');
    }
  });

  it('takes a pellet just above or below by rising or sinking to it, not by circling', () => {
    const bl = 0.3;
    // Where the fish starts (height, BL from the middle) and the pellet from it (BL): ahead, up.
    const cases = [
      [0, 0.3, -0.8],
      [0, 0, -1],
      [0, 0.3, 1],
      [0, -0.2, -1.2],
      // Far down, almost straight below: out of reach of the steepest dive.
      [2, 0.8, -5],
      [2, -0.5, -5],
    ];
    for (const seed of [1, 2, 3, 4, 5, 6]) {
      for (const [height = 0, ahead = 0, up = 0] of cases) {
        const label = `seed ${seed} pellet ${ahead},${up}`;
        const world = createWorld(seed);
        run(world, 3);
        place(world, 0, height * bl, 0.1, 0);
        world.fish.mind.hunger = 0.5;
        const pellet = world.food.pellets[0];
        if (!pellet) throw new Error('no pellet');
        pellet.stage = 'sinking';
        pellet.age = 0;
        pellet.position.x = ahead * bl;
        pellet.position.y = (height + up) * bl;
        pellet.position.z = 0.1;
        world.food.count = 1;
        let swept = 0;
        let yaw = world.fish.body.yaw;
        let eatenBy = -1;
        for (let i = 0; i < 200 && eatenBy < 0; i++) {
          stepWorld(world, DT, NO_POINTER);
          const next = world.fish.body.yaw;
          // Only once it is going for the food: before that it may be mid-turn on its own.
          if (world.fish.behavior.name === 'eat') {
            swept += Math.abs(Math.atan2(Math.sin(next - yaw), Math.cos(next - yaw)));
          }
          yaw = next;
          if (world.food.count === 0) eatenBy = i * DT;
        }
        expect(eatenBy, label).toBeGreaterThan(0);
        expect(eatenBy, label).toBeLessThan(Math.abs(up) > 3 ? 12 : 6);
        // At most a half turn to face it; circling round to line up sweeps a full turn or more.
        expect(swept, label).toBeLessThan(Math.PI);
      }
    }
  });

  it('keeps looking near where it ate for a while after the last pellet', () => {
    let searched = 0;
    for (let seed = 1; seed <= 8; seed++) {
      const world = createWorld(seed);
      run(world, 3);
      place(world, 0, 0.2, 0.1, 0);
      world.fish.mind.hunger = 1;
      stepWorld(world, DT, feedAt(world, 0.3));
      for (let i = 0; i < 900 && world.food.count > 0; i++) stepWorld(world, DT, NO_POINTER);
      expect(world.food.count).toBe(0);
      expect(world.fish.mind.foodSearch).toBeGreaterThan(0.9);

      const ate = { ...world.fish.body.position };
      let foraging = 0;
      let farthest = 0;
      for (let i = 0; i < 400; i++) {
        stepWorld(world, DT, NO_POINTER);
        const p = world.fish.body.position;
        if (world.fish.behavior.name !== 'forage') continue;
        foraging += 1;
        farthest = Math.max(farthest, Math.hypot(p.x - ate.x, p.y - ate.y, p.z - ate.z));
      }
      // Without the urge to look for more, a fed fish does not forage at all here.
      if (foraging >= 80) searched += 1;
      expect(farthest / world.tuning.bodyLength).toBeLessThan(5);
      // A minute on it has given up.
      run(world, 30);
      expect(world.fish.mind.foodSearch).toBe(0);
    }
    expect(searched).toBeGreaterThanOrEqual(6);
  });

  it('never holds more than a few pinches, however often the owner clicks', () => {
    const world = createWorld(1);
    for (let i = 0; i < 10; i++) stepWorld(world, DT, feedAt(world, -1 + i * 0.2));
    expect(world.food.count).toBe(PELLET_CAPACITY);
  });

  it('drops food from the settings button near the fish', () => {
    const world = createWorld(4);
    place(world, -1, 0, 0, 0);
    stepWorld(world, DT, { ...NO_POINTER, feedPresses: 1 });
    expect(world.food.count).toBe(3);
    for (const pellet of world.food.pellets) {
      if (pellet.stage !== 'free') expect(Math.abs(pellet.position.x + 1)).toBeLessThan(0.75);
    }
  });
});

describe('tapping the glass', () => {
  it('startles a fish right behind the glass, but only draws a look from afar', () => {
    for (const seed of [1, 2, 3, 4]) {
      const near = createWorld(seed);
      run(near, 3);
      place(near, 0, 0, 0.1, Math.PI / 2);
      stepWorld(near, DT, click(near, 0.1, 0));
      expect(near.fish.behavior.name).toBe('startle');

      const far = createWorld(seed);
      run(far, 3);
      place(far, -1.2, 0.3, -0.2, 0);
      stepWorld(far, DT, click(far, 1.4, -0.7));
      const seen = new Set<BehaviorName>();
      for (let i = 0; i < 100; i++) {
        stepWorld(far, DT, NO_POINTER);
        seen.add(far.fish.behavior.name);
      }
      expect(seen.has('startle')).toBe(false);
      expect(far.fish.perception.lastKnownConfidence).toBeGreaterThan(0);
    }
  });

  it('sends the fish into hiding by the plant after a run of taps', () => {
    for (const seed of [1, 2, 3, 4]) {
      const world = createWorld(seed);
      run(world, 3);
      place(world, 0.5, 0, 0, Math.PI);
      let hid = false;
      for (let i = 0; i < 200 && !hid; i++) {
        stepWorld(world, DT, i % 20 === 0 && i < 100 ? click(world, 0.6, 0.1) : NO_POINTER);
        hid = world.fish.behavior.name === 'hide';
      }
      expect(hid).toBe(true);
      // It gets there and stays tucked in for a while before coming out.
      let tucked = 0;
      let closest = Number.POSITIVE_INFINITY;
      const plant = world.decor.obstacles[1];
      if (!plant) throw new Error('no plant');
      for (let i = 0; i < 300; i++) {
        stepWorld(world, DT, NO_POINTER);
        const { behavior, body } = world.fish;
        if (behavior.name === 'hide' && behavior.stage === 1) {
          tucked += DT;
          const p = body.position;
          closest = Math.min(closest, Math.hypot(p.x - plant.center.x, p.z - plant.center.z));
        }
      }
      expect(tucked).toBeGreaterThan(2);
      expect(closest).toBeLessThan(0.45);
    }
  });
});

describe('night', () => {
  function asleepAtNight(seed: number): World {
    const world = createWorld(seed, { clockSec: MIDNIGHT + 23 * HOUR });
    run(world, 120);
    expect(isAsleep(world.fish.behavior)).toBe(true);
    return world;
  }

  it('goes to sleep on its bed, pale and still', () => {
    for (const seed of [1, 2, 3, 4, 5, 6]) {
      const world = asleepAtNight(seed);
      run(world, 60);
      const { pose, body, behavior, mind } = world.fish;
      const bed = world.decor.perches[behavior.spot];
      if (!bed) throw new Error('no bed');
      expect(behavior.spot).toBe(mind.sleepSpot);
      const { x, y, z } = body.position;
      expect(Math.hypot(x - bed.position.x, y - bed.position.y, z - bed.position.z)).toBeLessThan(
        0.03,
      );
      expect(pose.slump).toBeGreaterThan(0.9);
      expect(pose.pallor).toBeGreaterThan(0.5);
    }
  });

  it('sleeps through the pointer moving right in front of it', () => {
    for (const seed of [1, 2, 3]) {
      const world = asleepAtNight(seed);
      const pointer = scriptedPointer(world.bounds);
      const { x, y } = world.fish.body.position;
      for (let i = 0; i < 300; i++) {
        stepWorld(world, DT, pointer.moveTo(x + Math.sin(i * 0.7) * 0.2, y));
        expect(world.fish.behavior.name).toBe('sleep');
      }
    }
  });

  it('sleeps through pellets landing far from its bed', () => {
    for (const seed of [1, 2, 3]) {
      const world = asleepAtNight(seed);
      const bed = world.fish.body.position;
      // The far end of the tank from the bed.
      stepWorld(world, DT, feedAt(world, bed.x > 0 ? -1.4 : 1.4));
      for (let i = 0; i < 300; i++) {
        stepWorld(world, DT, NO_POINTER);
        expect(isAsleep(world.fish.behavior)).toBe(true);
      }
      expect(world.food.count).toBe(3);
    }
  });

  it('wakes with a small start when the glass is tapped, then goes back to sleep', () => {
    for (const seed of [1, 2, 3]) {
      const world = asleepAtNight(seed);
      stepWorld(world, DT, click(world, 0, 0));
      run(world, 1);
      expect(world.fish.behavior.name).not.toBe('sleep');
      expect(world.fish.mind.sleepiness).toBeLessThan(0.35);
      let backAt = -1;
      for (let i = 0; i < 6 * 600 && backAt < 0; i++) {
        stepWorld(world, DT, NO_POINTER);
        if (isAsleep(world.fish.behavior)) backAt = i * DT;
      }
      expect(backAt).toBeGreaterThan(60);
      expect(backAt).toBeLessThan(6 * 60);
    }
  });

  it('catches up after a long pause and goes to sleep if night has fallen', () => {
    const world = createWorld(3, { clockSec: MIDNIGHT + 12 * HOUR });
    run(world, 10);
    const hunger = world.fish.mind.hunger;
    let clock = world.clockSec + 11 * HOUR;
    for (let i = 0; i < 6000; i++) {
      clock += DT;
      stepWorld(world, DT, { ...NO_POINTER, clockSec: clock });
    }
    expect(world.lastGapSec).toBeGreaterThan(10 * HOUR);
    expect(world.fish.mind.hunger).toBeGreaterThan(hunger + 0.15);
    expect(Number.isFinite(world.fish.body.position.x)).toBe(true);
    expect(isAsleep(world.fish.behavior)).toBe(true);
  });
});

describe('hovering', () => {
  it('drifts and nods a little instead of hanging fixed in the water', () => {
    for (const seed of [1, 2, 3]) {
      const world = createWorld(seed);
      const bl = world.tuning.bodyLength;
      const from = vec3();
      let tracking = false;
      let moved = 0;
      let nodded = 0;
      for (let i = 0; i < 6000; i++) {
        stepWorld(world, DT, NO_POINTER);
        const { behavior, body } = world.fish;
        if (behavior.name !== 'hover' || behavior.elapsed < 2.5) {
          tracking = false;
          continue;
        }
        if (!tracking) {
          tracking = true;
          from.x = body.position.x;
          from.y = body.position.y;
          from.z = body.position.z;
        }
        const p = body.position;
        moved = Math.max(moved, Math.hypot(p.x - from.x, p.y - from.y, p.z - from.z) / bl);
        nodded = Math.max(nodded, Math.abs(body.pitch));
      }
      expect(moved).toBeGreaterThan(0.08);
      // Still a hover: it stays within a fraction of a body length.
      expect(moved).toBeLessThan(0.4);
      expect(nodded).toBeGreaterThan(0.04);
      expect(nodded).toBeLessThan(0.15);
    }
  });
});

describe('decor', () => {
  it('is never swum through, whatever the owner does', { timeout: 60_000 }, () => {
    for (let seed = 1; seed <= 30; seed++) {
      const world = createWorld(seed, { clockSec: MIDNIGHT + (8 + (seed % 14)) * HOUR });
      const inputRng = createRng(seed * 31);
      const pointer = scriptedPointer(world.bounds);
      const { halfWidth, halfHeight } = world.bounds;
      for (let i = 0; i < HOUR / DT; i++) {
        const roll = inputRng();
        const x = (inputRng() * 2 - 1) * halfWidth;
        const y = (inputRng() * 2 - 1) * halfHeight;
        const input: SimInput =
          roll < 0.002
            ? feedAt(world, x)
            : roll < 0.004
              ? click(world, x, y)
              : Math.floor(i / 3000) % 2
                ? pointer.moveTo(x * 0.2 + Math.sin(i * 0.01), y * 0.2)
                : NO_POINTER;
        stepWorld(world, DT, input);
        for (const o of world.decor.obstacles) {
          expect(obstacleRadius(o, world.fish.body.position)).toBeGreaterThan(0.999);
        }
      }
    }
  });
});

describe('replay', () => {
  it('replays exactly with clicks, food and a clock', () => {
    const play = () => {
      const world = createWorld(9, { clockSec: MIDNIGHT + 21.5 * HOUR });
      for (let i = 0; i < 6000; i++) {
        const input =
          i === 100 ? feedAt(world, 0.2) : i === 900 ? click(world, -0.4, 0.1) : NO_POINTER;
        stepWorld(world, DT, input);
      }
      return { fish: world.fish, food: world.food, daylight: world.daylight };
    };
    expect(play()).toEqual(play());
  });
});
