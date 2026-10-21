import { describe, expect, it } from 'vitest';
import {
  type Circadian,
  circadianAt,
  createDaylight,
  DAY_SEC,
  dayOfYear,
  type LightMoments,
  scheduledLevel,
  stepDaylight,
  sunTimes,
} from './daylight';

const at = (hours: number) => hours * 60;
const TIMER: LightMoments = { on: at(8), off: at(22) };

describe('scheduled light', () => {
  it('is day between the moments and night outside, ramping half an hour either side', () => {
    expect(scheduledLevel(at(12), TIMER)).toBe(1);
    expect(scheduledLevel(at(3), TIMER)).toBe(0);
    expect(scheduledLevel(at(7.5), TIMER)).toBe(0);
    expect(scheduledLevel(at(8), TIMER)).toBeCloseTo(0.5);
    expect(scheduledLevel(at(8.5), TIMER)).toBe(1);
    expect(scheduledLevel(at(22), TIMER)).toBeCloseTo(0.5);
    expect(scheduledLevel(at(22.5), TIMER)).toBe(0);
  });

  it('handles a schedule that runs past midnight, and one that never switches off', () => {
    const late: LightMoments = { on: at(20), off: at(6) };
    expect(scheduledLevel(at(23), late)).toBe(1);
    expect(scheduledLevel(at(12), late)).toBe(0);
    expect(scheduledLevel(at(9), { on: at(9), off: at(9) })).toBe(1);
  });

  it('never jumps between neighbouring minutes', () => {
    for (let m = 0; m < 1440; m++) {
      expect(Math.abs(scheduledLevel(m + 1, TIMER) - scheduledLevel(m, TIMER))).toBeLessThan(0.06);
    }
  });
});

describe('sun', () => {
  // Published times for Taipei (121.5 E); the time zone puts the estimate at 120 E, 6 minutes late.
  const cases = [
    {
      name: 'June solstice',
      date: Date.UTC(2026, 5, 21),
      sunrise: at(5 + 4 / 60),
      sunset: at(18 + 47 / 60),
    },
    {
      name: 'December solstice',
      date: Date.UTC(2026, 11, 21),
      sunrise: at(6 + 35 / 60),
      sunset: at(17 + 10 / 60),
    },
  ];
  for (const c of cases) {
    it(`rises and sets within 10 minutes of Taipei on the ${c.name}`, () => {
      const day = dayOfYear(c.date / 1000);
      const sun = sunTimes(day, 23.5, 480, { sunrise: 0, sunset: 0 });
      expect(Math.abs(sun.sunrise - c.sunrise)).toBeLessThan(10);
      expect(Math.abs(sun.sunset - c.sunset)).toBeLessThan(10);
    });
  }

  it('counts days of the year from local midnight', () => {
    expect(dayOfYear(Date.UTC(2026, 0, 1, 23) / 1000)).toBe(1);
    expect(dayOfYear(Date.UTC(2026, 11, 31) / 1000)).toBe(365);
  });
});

describe('circadian clock', () => {
  const c: Circadian = { sleepiness: 0, activity: 1, afternoon: 0 };
  const read = (hours: number) => ({ ...circadianAt(at(hours), TIMER, c) });

  it('is awake by day and asleep by night, drowsy through the last hour of light', () => {
    expect(read(12).sleepiness).toBe(0);
    expect(read(8.5).sleepiness).toBeLessThan(0.1);
    expect(read(21).sleepiness).toBe(0);
    expect(read(21.5).sleepiness).toBeGreaterThan(0.2);
    expect(read(21.5).sleepiness).toBeLessThan(0.5);
    expect(read(22.4).sleepiness).toBeGreaterThan(0.9);
    expect(read(3).sleepiness).toBe(1);
    expect(read(7.75).sleepiness).toBeGreaterThan(0.5);
  });

  it('is brisk after lights-on and lazy in the afternoon', () => {
    expect(read(8.5).activity).toBeGreaterThan(read(11).activity);
    expect(read(15).activity).toBeLessThan(read(11).activity);
    expect(read(15).afternoon).toBeGreaterThan(0.9);
    expect(read(10).afternoon).toBe(0);
  });
});

describe('shown daylight', () => {
  it('eases to a new schedule instead of snapping', () => {
    const daylight = createDaylight();
    const noon = Date.UTC(2026, 9, 21, 12) / 1000;
    const schedule = { mode: 'timer' as const, lightsOnHour: 8, lightsOffHour: 22 };
    stepDaylight(daylight, schedule, noon, 480, 0, true);
    expect(daylight.level).toBe(1);
    // Lights now switched off at 11:00: it is night, but the light dims over a minute or so.
    schedule.lightsOffHour = 11;
    let biggestStep = 0;
    let level = daylight.level;
    for (let i = 0; i < 1200; i++) {
      stepDaylight(daylight, schedule, noon + i * 0.1, 480, 0.1, false);
      biggestStep = Math.max(biggestStep, Math.abs(daylight.level - level));
      level = daylight.level;
    }
    expect(daylight.target).toBe(0);
    expect(biggestStep).toBeLessThan(0.01);
    expect(daylight.level).toBeLessThan(0.01);
  });

  it('has a warm tint only halfway through a change', () => {
    const daylight = createDaylight();
    const schedule = { mode: 'timer' as const, lightsOnHour: 8, lightsOffHour: 22 };
    const day = Date.UTC(2026, 9, 21) / 1000;
    stepDaylight(daylight, schedule, day + 8 * 3600, 480, 0, true);
    expect(daylight.warmth).toBeCloseTo(1);
    stepDaylight(daylight, schedule, day + 13 * 3600, 480, 0, true);
    expect(daylight.warmth).toBe(0);
    expect(DAY_SEC).toBe(86400);
  });
});
