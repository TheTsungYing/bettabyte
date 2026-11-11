import { describe, expect, it } from 'vitest';
import { FLINCH_SIZE } from './brain';
import { wrapAngle } from './math';
import { NEVER, recordFeeding } from './memory';
import { hasNest, stepNest } from './nest';
import type { PointerStimulus } from './perception';
import { DEFAULT_TEMPERAMENT } from './temperament';
import { scriptedPointer } from './testing';
import { vec3 } from './vec3';
import { createWorld, DEFAULT_CLOCK_SEC, type SimInput, stepWorld, type World } from './world';

const DT = 0.1;
const HOUR = 3600;
const DAY = 24 * HOUR;
const MIDNIGHT = DEFAULT_CLOCK_SEC - 10 * HOUR;
const NO_POINTER: SimInput = { pointer: null, pointerTravel: 0 };

/** A middling fish, so these tests are about learning rather than temperament. */
function fish(seed: number, clockSec = DEFAULT_CLOCK_SEC): World {
  return createWorld(seed, { clockSec, temperament: DEFAULT_TEMPERAMENT });
}

function run(world: World, seconds: number, input: (t: number) => SimInput = () => NO_POINTER) {
  const steps = Math.round(seconds / DT);
  for (let i = 0; i < steps; i++) stepWorld(world, DT, input(i * DT));
}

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
}

/** A pointer drifting slowly in a small circle on the glass at (x, y): gentle, and present. */
function gentlePointer(world: World, x: number, y: number) {
  const pointer = scriptedPointer(world.bounds, x, y);
  return (t: number): PointerStimulus =>
    pointer.moveTo(x + 0.05 * Math.cos(t * 3), y + 0.05 * Math.sin(t * 3));
}

describe('getting used to taps', () => {
  it('startles at first, then only flinches, then only looks; a couple of hours later it startles again', () => {
    const world = fish(3);
    const tap = (): SimInput => ({
      ...NO_POINTER,
      clicks: [vec3(0.05, 0, world.bounds.halfDepth)],
    });
    const reactions: number[] = [];
    for (let i = 0; i < 12; i++) {
      place(world, 0, 0, 0.3, Math.PI / 2);
      run(world, 30);
      place(world, 0, 0, 0.3, Math.PI / 2);
      stepWorld(world, DT, tap());
      reactions.push(world.fish.brain.startled);
    }
    expect(reactions.slice(0, 4)).toEqual([1, 1, 1, 1]);
    expect(reactions.slice(5, 9)).toContain(FLINCH_SIZE);
    expect(reactions.slice(10)).toEqual([0, 0]);
    // Still turns to look at the tap.
    expect(world.fish.perception.glanceSec).toBeGreaterThan(0);

    run(world, 2.5 * HOUR);
    place(world, 0, 0, 0.3, Math.PI / 2);
    stepWorld(world, DT, tap());
    expect(world.fish.brain.startled).toBe(1);
  });
});

describe('trust shows in how close the fish comes', () => {
  function watchDistance(trust: number): number {
    const world = fish(7);
    world.fish.memory.trust = trust;
    place(world, 0, 0, 0, Math.PI / 2);
    const pointer = gentlePointer(world, 0, 0);
    const distances: number[] = [];
    // Interest wears off after half a minute or so (novelty); measure while it lasts.
    run(world, 30, (t) => {
      const input = pointer(t);
      const attending = ['watch', 'beg'].includes(world.fish.behavior.name);
      if (t > 8 && attending) distances.push(world.fish.perception.distance);
      return input;
    });
    expect(distances.length).toBeGreaterThan(50);
    return distances.reduce((a, b) => a + b, 0) / distances.length;
  }

  it('a tame fish nearly touches the glass, a shy one keeps well back', () => {
    const tame = watchDistance(1);
    const stranger = watchDistance(0);
    const shy = watchDistance(-1);
    expect(tame).toBeLessThan(1.1);
    expect(stranger).toBeGreaterThan(tame + 0.3);
    expect(shy).toBeGreaterThan(stranger + 0.5);
    expect(shy).toBeGreaterThan(2.2);
  });
});

describe('the begging dance', () => {
  function hungryTameFish(trust: number): World {
    const world = fish(11);
    world.fish.memory.trust = trust;
    world.fish.mind.hunger = 0.6;
    place(world, 0, 0, 0, Math.PI / 2);
    return world;
  }

  it('a tame, peckish fish dances in front of its owner, then eats what it is given', () => {
    const world = hungryTameFish(0.8);
    const pointer = gentlePointer(world, 0.2, 0.1);
    let begged = false;
    const heights: number[] = [];
    const pitches: number[] = [];
    const turns: number[] = [];
    let biggestKick = 0;
    let lastVy = Number.NaN;
    run(world, 60, (t) => {
      const { behavior, body, prevBody } = world.fish;
      if (behavior.name === 'beg') {
        begged = true;
        if (behavior.stage === 1 && behavior.elapsed - behavior.stageStart > 3) {
          heights.push(body.position.y);
          pitches.push(body.pitch);
          // How far it is turned from facing the pointer straight on.
          const p = world.fish.perception.pointer;
          const facing = Math.atan2(-(p.z - body.position.z), p.x - body.position.x);
          turns.push(Math.abs(wrapAngle(body.yaw - facing)));
          // Jerks show up as sudden changes of vertical speed from one tick to the next.
          const vy = (body.position.y - prevBody.position.y) / DT;
          if (!Number.isNaN(lastVy)) biggestKick = Math.max(biggestKick, Math.abs(vy - lastVy));
          lastVy = vy;
        }
      }
      return pointer(t);
    });
    expect(begged).toBe(true);
    const bl = world.tuning.bodyLength;
    const rise = (Math.max(...heights) - Math.min(...heights)) / bl;
    // A gentle rocking: it rises and falls, nose leading, without jerks.
    expect(rise).toBeGreaterThan(0.25);
    expect(rise).toBeLessThan(0.6);
    expect(Math.max(...pitches) - Math.min(...pitches)).toBeGreaterThan(0.2);
    expect(biggestKick / bl).toBeLessThan(0.5);
    // Turned partly sideways, so the owner sees its side rather than just its face.
    const meanTurn = turns.reduce((a, b) => a + b, 0) / turns.length;
    expect(meanTurn).toBeGreaterThan(0.4);
    expect(meanTurn).toBeLessThan(1.1);

    stepWorld(world, DT, {
      ...pointer(60),
      clicks: [vec3(0.2, world.bounds.halfHeight + 0.05, 0)],
    });
    let ate = false;
    run(world, 30, (t) => {
      if (world.fish.behavior.name === 'eat') ate = true;
      return pointer(60 + t);
    });
    expect(ate).toBe(true);
  });

  it('a fish that has only just met its owner never begs', () => {
    const world = hungryTameFish(0);
    const pointer = gentlePointer(world, 0.2, 0.1);
    run(world, 120, (t) => {
      expect(world.fish.behavior.name).not.toBe('beg');
      return pointer(t);
    });
  });

  it('gives up when no food comes, and does not beg again for about ten minutes', () => {
    const world = hungryTameFish(0.8);
    const pointer = gentlePointer(world, 0.2, 0.1);
    let ended = -1;
    let again = -1;
    run(world, 900, (t) => {
      const begging = world.fish.behavior.name === 'beg';
      if (ended < 0 && !begging && t > 5 && world.fish.memory.begCooldownSec > 0) ended = t;
      if (ended >= 0 && again < 0 && begging) again = t;
      return pointer(t);
    });
    expect(ended).toBeGreaterThan(0);
    expect(again < 0 || again - ended > 590).toBe(true);
  });
});

describe('the bubble nest', () => {
  function relaxedFish(trust: number): World {
    const world = fish(13, MIDNIGHT + 9 * HOUR);
    world.fish.memory.trust = trust;
    world.fish.memory.lastAteClock = world.clockSec - HOUR;
    world.fish.mind.hunger = 0.2;
    return world;
  }

  it('a fish at ease blows a nest in the corner over the hammock during the day', () => {
    const world = relaxedFish(0.7);
    let building = 0;
    run(world, 3 * HOUR, () => {
      if (world.fish.behavior.name === 'nest') building += DT;
      return NO_POINTER;
    });
    expect(building).toBeGreaterThan(120);
    expect(world.nest.size).toBeGreaterThan(0.1);
    // The fish built from its station by the raft.
    expect(world.nest.centre.x).toBeGreaterThan(world.bounds.halfWidth * 0.6);
  });

  it('a shy fish, or one scared within the hour, does not build', () => {
    const shy = relaxedFish(-0.5);
    run(shy, 3 * HOUR);
    expect(hasNest(shy.nest)).toBe(false);

    const scared = relaxedFish(0.7);
    run(scared, 3 * HOUR, () => {
      scared.fish.memory.lastScareClock = scared.clockSec - 600;
      return NO_POINTER;
    });
    expect(hasNest(scared.nest)).toBe(false);
  });

  it('an untended nest is gone within a day and a half', () => {
    const world = relaxedFish(0.7);
    world.nest.size = 1;
    stepNest(world.nest, 30 * HOUR);
    expect(hasNest(world.nest)).toBe(true);
    stepNest(world.nest, 7 * HOUR);
    expect(world.nest.size).toBe(0);
  });
});

describe('waiting for dinner', () => {
  it('after three evenings fed at nine, waits by the surface from about ten to nine', () => {
    const share = (habit: boolean): number => {
      const world = fish(17, MIDNIGHT + 3 * DAY + 20 * HOUR + 35 * 60);
      if (habit) {
        for (const day of [0, 1, 2])
          recordFeeding(world.fish.memory, MIDNIGHT + day * DAY + 21 * HOUR);
      }
      world.fish.mind.hunger = 0.3;
      let up = 0;
      let total = 0;
      run(world, 30 * 60, () => {
        const minute = (world.clockSec - MIDNIGHT - 3 * DAY) / 60 - 20 * 60;
        if (minute >= 50) {
          total++;
          if (world.fish.body.position.y > world.bounds.halfHeight * 0.4) up++;
        }
        return NO_POINTER;
      });
      return up / total;
    };
    const waiting = share(true);
    expect(waiting).toBeGreaterThan(0.5);
    expect(waiting).toBeGreaterThan(share(false) + 0.25);
  });
});

describe('greeting', () => {
  it('a tame fish swims over when its owner comes back after a while', () => {
    const world = fish(19);
    world.fish.memory.trust = 0.9;
    place(world, -1, -0.3, -0.3, 0);
    run(world, 11 * 60);
    expect(world.fish.memory.greetSec).toBe(0);
    const pointer = gentlePointer(world, 0.5, 0.2);
    let greeted = false;
    let closest = Number.POSITIVE_INFINITY;
    run(world, 20, (t) => {
      const input = pointer(t);
      if (world.fish.memory.greetSec > 0) greeted = true;
      if (world.fish.perception.hasPointer)
        closest = Math.min(closest, world.fish.perception.distance);
      return input;
    });
    expect(greeted).toBe(true);
    expect(closest).toBeLessThan(1.5);
  });

  it('greets an owner who comes back to the desktop after the wallpaper was paused', () => {
    const world = fish(19);
    world.fish.memory.trust = 0.9;
    place(world, -1, -0.3, -0.3, 0);
    const pointer = gentlePointer(world, 0.5, 0.2);
    // The pointer is on the glass right up to the pause, so in sim time it was never away.
    run(world, 2 * 60, pointer);
    expect(world.fish.memory.greetSec).toBe(0);

    let clock = world.clockSec + HOUR;
    let greeted = false;
    run(world, 5, (t) => {
      clock += DT;
      if (world.fish.memory.greetSec > 0) greeted = true;
      return { ...pointer(t), clockSec: clock };
    });
    expect(world.lastGapSec).toBeGreaterThan(0.9 * HOUR);
    expect(greeted).toBe(true);
  });
});

describe('after the wallpaper was paused', () => {
  it('does not head straight for a lie-down that fell due while nothing ran', () => {
    let rested = 0;
    for (let seed = 1; seed <= 8; seed++) {
      const world = fish(seed);
      run(world, 10);
      world.fish.mind.sinceRest = world.fish.mind.restDue;
      let clock = world.clockSec + HOUR;
      let lay = false;
      // A minute is too short to tire from swimming; before the fix every fish lay down in 3 s.
      run(world, 60, () => {
        clock += DT;
        if (world.fish.behavior.name === 'rest') lay = true;
        return { ...NO_POINTER, clockSec: clock };
      });
      if (lay) rested += 1;
    }
    expect(rested).toBe(0);
  });
});

describe('a tap far away', () => {
  it('frightens no more for an earlier tap right beside the fish', () => {
    const world = fish(3);
    const tapAt = (x: number): SimInput => ({
      ...NO_POINTER,
      clicks: [vec3(x, 0, world.bounds.halfDepth)],
    });
    place(world, -1.4, 0, 0.3, Math.PI / 2);
    stepWorld(world, DT, tapAt(-1.4));
    expect(world.fish.mind.fear).toBeGreaterThan(0.1);

    run(world, 5 * 60);
    place(world, -1.4, 0, 0.3, Math.PI / 2);
    const before = world.fish.mind.fear;
    // Over 9 body lengths off: beyond the reach where a tap adds any fear.
    stepWorld(world, DT, tapAt(1.4));
    expect(world.fish.perception.tapDistance).toBeGreaterThan(9);
    expect(world.fish.mind.fear).toBeLessThanOrEqual(before);
  });
});

describe('a fresh fish', () => {
  it('starts as a stranger with no habits and no nest', () => {
    const world = fish(1);
    const m = world.fish.memory;
    expect(m.trust).toBe(0);
    expect(m.routine.every((v) => v === 0)).toBe(true);
    expect(m.lastAteClock).toBe(NEVER);
    expect(hasNest(world.nest)).toBe(false);
  });

  it('settles in for an hour before it builds a nest, even fed and left in peace', () => {
    const world = fish(13, MIDNIGHT + 9 * HOUR);
    world.fish.memory.trust = 0.7;
    world.fish.memory.lastAteClock = world.clockSec;
    world.fish.mind.hunger = 0.2;
    // Ease comes back over the last quarter of the hour.
    run(world, 44 * 60, () => {
      expect(world.fish.behavior.name).not.toBe('nest');
      return NO_POINTER;
    });
  });
});
