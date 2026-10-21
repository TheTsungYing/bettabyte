import { describe, expect, it } from 'vitest';
import { habituate, markPlace, recordFeeding } from './memory';
import { MEMORY_VERSION, parseMemory, restoreMemory, snapshotMemory } from './memory-codec';
import { growNest } from './nest';
import { createWorld, DEFAULT_CLOCK_SEC, stepWorld } from './world';

const HOUR = 3600;

/** A world whose fish has learned a few things. */
function experienced() {
  const world = createWorld(5);
  const m = world.fish.memory;
  m.trust = 0.62;
  m.gainedToday = 0.05;
  habituate(m, 'tap', 1);
  recordFeeding(m, world.clockSec - 2 * HOUR);
  markPlace(m, 30, 1.5);
  m.familiarity[12] = 0.7;
  m.lastAteClock = world.clockSec - 2 * HOUR;
  m.lastScareClock = world.clockSec - 5 * HOUR;
  world.fish.mind.hunger = 0.2;
  growNest(world.nest, 0.6);
  world.nest.tendedClock = world.clockSec - HOUR;
  return world;
}

/** Through JSON and back, as storage would. */
const roundTrip = (value: unknown): unknown => JSON.parse(JSON.stringify(value));

describe('saved memory', () => {
  it('comes back the same after a save and a restore at the same moment', () => {
    const before = experienced();
    const saved = parseMemory(roundTrip(snapshotMemory(before)));
    expect(saved).not.toBeNull();
    const after = createWorld(5);
    expect(restoreMemory(after, saved as NonNullable<typeof saved>)).toBe(0);
    const a = before.fish.memory;
    const b = after.fish.memory;
    expect(b.trust).toBeCloseTo(a.trust, 4);
    expect(b.habituation.tap).toBeCloseTo(a.habituation.tap, 4);
    expect(b.routine).toEqual(a.routine.map((v) => Math.round(v * 1e4) / 1e4));
    expect(b.place[30]).toBeCloseTo(1.5, 4);
    expect(b.familiarity[12]).toBeCloseTo(0.7, 4);
    expect(b.lastAteClock).toBe(Math.round(a.lastAteClock));
    expect(after.fish.mind.hunger).toBeCloseTo(0.2, 4);
    expect(after.nest.size).toBeCloseTo(0.6, 4);
  });

  it('catches up on the time the wallpaper was off', () => {
    const before = experienced();
    const saved = parseMemory(roundTrip(snapshotMemory(before)));
    const later = createWorld(5, { clockSec: DEFAULT_CLOCK_SEC + 10 * 24 * HOUR });
    const gap = restoreMemory(later, saved as NonNullable<typeof saved>);
    expect(gap).toBe(10 * 24 * HOUR);
    expect(later.lastGapSec).toBe(gap);
    // Trust fades with a 30-day half-life; the nest is long gone; the fish is hungry.
    expect(later.fish.memory.trust).toBeCloseTo(0.62 * 0.5 ** (10 / 30), 3);
    expect(later.nest.size).toBe(0);
    expect(later.fish.mind.hunger).toBe(1);
    expect(later.fish.memory.habituation.tap).toBeGreaterThan(0.99);
  });

  it('does not catch up, or keep future time stamps, when the clock went back', () => {
    const before = experienced();
    const saved = parseMemory(roundTrip(snapshotMemory(before)));
    const earlier = createWorld(5, { clockSec: DEFAULT_CLOCK_SEC - 30 * 24 * HOUR });
    expect(restoreMemory(earlier, saved as NonNullable<typeof saved>)).toBe(0);
    expect(earlier.fish.memory.trust).toBeCloseTo(0.62, 4);
    expect(earlier.fish.memory.lastAteClock).toBeLessThanOrEqual(earlier.clockSec);
    expect(earlier.nest.tendedClock).toBeLessThanOrEqual(earlier.clockSec);
  });

  it('turns away data that is not a memory, from a newer version, or without a time', () => {
    const good = roundTrip(snapshotMemory(experienced())) as Record<string, unknown>;
    expect(parseMemory(null)).toBeNull();
    expect(parseMemory('hello')).toBeNull();
    expect(parseMemory([1, 2, 3])).toBeNull();
    expect(parseMemory({ ...good, v: MEMORY_VERSION + 1 })).toBeNull();
    expect(parseMemory({ ...good, clock: 'yesterday' })).toBeNull();
  });

  it('repairs missing or impossible fields one by one', () => {
    const good = roundTrip(snapshotMemory(experienced())) as Record<string, unknown>;
    const saved = parseMemory({
      ...good,
      trust: 7,
      hunger: Number.NaN,
      routine: [1, 2, 3],
      place: 'everywhere',
      habituation: { tap: -4 },
      nest: null,
    });
    expect(saved).not.toBeNull();
    const s = saved as NonNullable<typeof saved>;
    expect(s.trust).toBe(1);
    expect(s.hunger).toBe(0.5);
    expect(s.routine.every((v) => v === 0)).toBe(true);
    expect(s.place.every((v) => v === 0)).toBe(true);
    expect(s.habituation.tap).toBeGreaterThan(0);
    expect(s.habituation.flick).toBe(1);
    expect(s.nest.size).toBe(0);
  });

  it('keeps the fish replaying exactly after a restore', () => {
    const play = () => {
      const world = createWorld(9);
      restoreMemory(world, parseMemory(roundTrip(snapshotMemory(experienced()))) as never);
      for (let i = 0; i < 3000; i++) stepWorld(world, 0.1, { pointer: null, pointerTravel: 0 });
      return world.fish;
    };
    expect(play()).toEqual(play());
  });
});
