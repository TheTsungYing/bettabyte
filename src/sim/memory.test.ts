import { describe, expect, it } from 'vitest';
import {
  catchUpMemory,
  cellAt,
  createMemory,
  dailyTrustCap,
  expectMeal,
  gainTrust,
  HABIT_FLOOR,
  habituate,
  loseTrust,
  type Memory,
  markPlace,
  noveltyOf,
  recordFeeding,
  stepMemory,
  TRUST,
} from './memory';
import { DEFAULT_TEMPERAMENT, TEMPERAMENT_TRAITS, temperamentFromSeed } from './temperament';
import { DEFAULT_CLOCK_SEC, DEFAULT_TANK_BOUNDS } from './world';

const DAY = 86400;
const HOUR = 3600;
const MIDNIGHT = DEFAULT_CLOCK_SEC - 10 * HOUR;
const T = DEFAULT_TEMPERAMENT;

/** A day of gentle care: a meal of six pellets at 21:00 and two minutes of slow company. */
function gentleDay(m: Memory, day: number): void {
  const evening = MIDNIGHT + day * DAY + 21 * HOUR;
  for (let i = 0; i < 6; i++) gainTrust(m, TRUST.feed, evening, T);
  for (let s = 0; s < 120; s++) gainTrust(m, TRUST.company, evening + 60 + s, T);
  catchUpMemory(m, DAY);
}

describe('trust', () => {
  it('grows over days of gentle care: noticeable by day 3, clearly tame by day 7', () => {
    const m = createMemory();
    const trust: number[] = [];
    for (let day = 0; day < 14; day++) {
      gentleDay(m, day);
      trust.push(m.trust);
    }
    expect(trust[2]).toBeGreaterThanOrEqual(0.3);
    expect(trust[6]).toBeGreaterThanOrEqual(0.6);
    expect(trust[13]).toBeGreaterThan(0.8);
    expect(trust[13]).toBeLessThan(0.95);
  });

  it('cannot be won in a single day, however long the company', () => {
    const m = createMemory();
    const start = MIDNIGHT + 9 * HOUR;
    for (let s = 0; s < 12 * HOUR; s++) gainTrust(m, TRUST.company, start + s, T);
    expect(m.gainedToday).toBeCloseTo(dailyTrustCap(T), 6);
    expect(m.trust).toBeLessThanOrEqual(dailyTrustCap(T));
    // The next day the allowance is back.
    gainTrust(m, TRUST.company * 60, start + DAY, T);
    expect(m.trust).toBeGreaterThan(dailyTrustCap(T));
  });

  it('weighs a scare at about half a good day', () => {
    expect(TRUST.scare / dailyTrustCap(T)).toBeCloseTo(0.5, 1);
  });

  it('a rough day undoes a week; keeping it up makes a shy fish', () => {
    const m = createMemory();
    for (let day = 0; day < 7; day++) gentleDay(m, day);
    expect(m.trust).toBeGreaterThan(0.6);
    // Ten scares and five minutes of rough motion close by.
    const roughDay = () => {
      for (let i = 0; i < 10; i++) loseTrust(m, TRUST.scare);
      for (let s = 0; s < 300; s++) loseTrust(m, TRUST.rough);
      catchUpMemory(m, DAY);
    };
    roughDay();
    expect(m.trust).toBeLessThan(0.1);
    for (let day = 0; day < 5; day++) roughDay();
    expect(m.trust).toBeLessThan(-0.5);
    expect(m.trust).toBeGreaterThan(-1);
  });

  it('fades halfway back to a stranger after a month without the owner', () => {
    const m = createMemory();
    m.trust = 0.8;
    catchUpMemory(m, 30 * DAY);
    expect(m.trust).toBeCloseTo(0.4, 3);
    m.trust = -0.6;
    catchUpMemory(m, 30 * DAY);
    expect(m.trust).toBeCloseTo(-0.3, 3);
  });

  it('bold fish warm up a little faster than timid ones', () => {
    const bold = { ...T, boldness: 0.8 };
    const timid = { ...T, boldness: 0.2 };
    expect(dailyTrustCap(bold)).toBeGreaterThan(dailyTrustCap(T));
    expect(dailyTrustCap(timid)).toBeLessThan(dailyTrustCap(T));
    expect(dailyTrustCap(bold) / dailyTrustCap(timid)).toBeCloseTo(1.5, 1);
  });
});

describe('habituation', () => {
  it('a run of taps wears the alarm down toward a floor, never to nothing', () => {
    const m = createMemory();
    const after: number[] = [];
    for (let i = 0; i < 20; i++) {
      after.push(m.habituation.tap);
      habituate(m, 'tap', 1);
    }
    // Tap 5 still lands at about half strength; by tap 10 a third or less.
    expect(after[4]).toBeGreaterThan(0.45);
    expect(after[4]).toBeLessThan(0.55);
    expect(after[9]).toBeLessThan(0.3);
    expect(m.habituation.tap).toBeGreaterThan(HABIT_FLOOR);
    expect(m.habituation.flick).toBe(1);
  });

  it('comes back halfway in 25 minutes and almost fully in two hours', () => {
    const m = createMemory();
    for (let i = 0; i < 10; i++) habituate(m, 'tap', 1);
    const low = m.habituation.tap;
    catchUpMemory(m, 25 * 60);
    expect(m.habituation.tap).toBeCloseTo(low + (1 - low) / 2, 3);
    catchUpMemory(m, 95 * 60);
    expect(m.habituation.tap).toBeGreaterThan(0.9);
  });
});

describe('routine memory', () => {
  function feedOn(m: Memory, days: number[], hour: number, minute = 0): void {
    for (const day of days) recordFeeding(m, MIDNIGHT + day * DAY + hour * HOUR + minute * 60);
  }

  /** Waiting at hh:mm on `day`, with the memory faded to that moment. */
  function waitingAt(m: Memory, day: number, hour: number, minute: number): number {
    const copy: Memory = { ...m, routine: [...m.routine] };
    const last = Math.max(...[m.lastFedClock, MIDNIGHT]);
    const now = MIDNIGHT + day * DAY + hour * HOUR + minute * 60;
    catchUpMemory(copy, now - last);
    expectMeal(copy, hour * 60 + minute);
    return copy.waiting;
  }

  it('after three evenings at nine, waits from about 20:47 until about 21:30 on the fourth', () => {
    const m = createMemory();
    feedOn(m, [0, 1, 2], 21);
    expect(waitingAt(m, 3, 20, 30)).toBe(0);
    expect(waitingAt(m, 3, 20, 50)).toBeGreaterThan(0);
    expect(waitingAt(m, 3, 21, 25)).toBeGreaterThan(0);
    expect(waitingAt(m, 3, 21, 40)).toBe(0);
    expect(waitingAt(m, 3, 9, 0)).toBe(0);
  });

  it('counts meals within half an hour of each other as the same habit', () => {
    const m = createMemory();
    recordFeeding(m, MIDNIGHT + 20 * HOUR + 50 * 60);
    recordFeeding(m, MIDNIGHT + DAY + 21 * HOUR + 10 * 60);
    recordFeeding(m, MIDNIGHT + 2 * DAY + 21 * HOUR);
    expect(waitingAt(m, 3, 20, 55)).toBeGreaterThan(0);
  });

  it('does not wait for a time it was fed only once or twice', () => {
    const m = createMemory();
    feedOn(m, [0, 1], 21);
    expect(waitingAt(m, 2, 20, 55)).toBe(0);
  });

  it('a second pinch in the same meal is not another meal', () => {
    const m = createMemory();
    for (const day of [0, 1]) {
      for (let k = 0; k < 4; k++) recordFeeding(m, MIDNIGHT + day * DAY + 21 * HOUR + k * 60);
    }
    expect(waitingAt(m, 2, 20, 55)).toBe(0);
  });

  it('stops waiting within about a week once the habit ends', () => {
    const m = createMemory();
    feedOn(m, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9], 21);
    expect(waitingAt(m, 11, 20, 55)).toBeGreaterThan(0);
    expect(waitingAt(m, 13, 20, 55)).toBeGreaterThan(0);
    expect(waitingAt(m, 19, 20, 55)).toBe(0);
  });

  it('handles a habit across midnight', () => {
    const m = createMemory();
    recordFeeding(m, MIDNIGHT + 23 * HOUR + 55 * 60);
    recordFeeding(m, MIDNIGHT + DAY + 24 * HOUR + 5 * 60);
    recordFeeding(m, MIDNIGHT + 2 * DAY + 24 * HOUR);
    expect(waitingAt(m, 3, 23, 50)).toBeGreaterThan(0);
  });
});

describe('place memory and familiarity', () => {
  const bounds = DEFAULT_TANK_BOUNDS;

  it('maps the front view onto 8 x 4 cells', () => {
    expect(cellAt(-bounds.halfWidth, -bounds.halfHeight, bounds)).toBe(0);
    expect(cellAt(bounds.halfWidth, bounds.halfHeight, bounds)).toBe(31);
    expect(cellAt(0.01, 0.01, bounds)).toBe(2 * 8 + 4);
  });

  it('remembers where good things happened for days, mostly gone in a week', () => {
    const m = createMemory();
    const cell = cellAt(-0.6, bounds.halfHeight, bounds);
    markPlace(m, cell, 2);
    catchUpMemory(m, 2 * DAY);
    expect(m.place[cell]).toBeCloseTo(1, 3);
    catchUpMemory(m, 5 * DAY);
    expect(m.place[cell]).toBeLessThan(0.2);
  });

  it('a corner it has not visited stands out once it knows the rest; nothing does after a night away', () => {
    const m = createMemory();
    const home = cellAt(0, 0, bounds);
    const corner = cellAt(-1, -0.5, bounds);
    expect(noveltyOf(m, corner)).toBe(0);
    for (let i = 0; i < 1200; i++) stepMemory(m, home, MIDNIGHT + 10 * HOUR + i * 0.1, 0.1);
    expect(m.familiarity[home]).toBeGreaterThan(0.6);
    expect(noveltyOf(m, corner)).toBe(1);
    expect(noveltyOf(m, home)).toBe(0);
    catchUpMemory(m, 12 * HOUR);
    expect(noveltyOf(m, corner)).toBe(0);
  });
});

describe('temperament', () => {
  it('is the same for the same seed and differs between fish', () => {
    expect(temperamentFromSeed(7)).toEqual(temperamentFromSeed(7));
    expect(temperamentFromSeed(7)).not.toEqual(temperamentFromSeed(8));
  });

  it('stays between 0.2 and 0.8, most fish near the middle', () => {
    for (const trait of TEMPERAMENT_TRAITS) {
      const values = Array.from({ length: 1000 }, (_, seed) => temperamentFromSeed(seed)[trait]);
      expect(Math.min(...values)).toBeGreaterThanOrEqual(0.2);
      expect(Math.max(...values)).toBeLessThanOrEqual(0.8);
      const mean = values.reduce((a, b) => a + b, 0) / values.length;
      expect(mean).toBeCloseTo(0.5, 1);
      const middling = values.filter((v) => Math.abs(v - 0.5) < 0.15).length / values.length;
      expect(middling).toBeGreaterThan(0.6);
    }
  });
});
