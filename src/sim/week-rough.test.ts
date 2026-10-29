import { describe, expect, it } from 'vitest';
import { liveWeek, nestDays } from './owner-week';

/*
 * The other side of the acceptance criterion: the same week, but the owner swipes the mouse at
 * the fish and taps the glass beside it every day. The fish turns shy.
 */
describe('a week with a rough owner', { timeout: 300_000 }, () => {
  const week = liveWeek(4, 'rough');
  const first = week[0];
  const last = week[6];
  if (!first || !last) throw new Error('a week has seven days');
  // Six fish, for what one fish's week is too noisy to show: the driftwood leaves little room
  // to back away into, and an evening's visit or a day by the plant swings a lot.
  const weeks = [1, 2, 3, 5, 6].map((seed) => liveWeek(seed, 'rough')).concat([week]);
  const mean = (day: number, value: (report: NonNullable<(typeof week)[number]>) => number) => {
    const days = weeks.map((w) => w[day]).filter((d) => d !== undefined);
    const values = days.map(value).filter((v) => Number.isFinite(v));
    return values.reduce((sum, v) => sum + v, 0) / values.length;
  };

  it('distrusts its owner by the end of the week', () => {
    expect(last.trust).toBeLessThan(0);
    expect(last.trust).toBeLessThan(first.trust);
  });

  it('keeps further back at the evening visit, even when it is gentle', () => {
    const distance = (day: number) => mean(day, (d) => d.visitDistance);
    expect(distance(6)).toBeGreaterThan(distance(0) + 0.2);
    expect(distance(6)).toBeGreaterThan(1.8);
  });

  it('never begs and hardly builds a nest', () => {
    expect(week.reduce((n, day) => n + day.begs, 0)).toBe(0);
    expect(nestDays(week)).toBeLessThanOrEqual(1);
  });

  it('spends more of its day near the plant', () => {
    const share = (day: number) => mean(day, (d) => d.nearPlantShare);
    expect(share(6)).toBeGreaterThan(share(0) + 0.01);
  });
});
