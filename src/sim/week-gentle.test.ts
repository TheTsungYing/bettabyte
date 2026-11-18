import { describe, expect, it } from 'vitest';
import { liveWeek, nestDays } from './owner-week';

/*
 * The phase 4 acceptance criterion, fast-forwarded: a week of gentle care (a few slow visits a
 * day and dinner around nine) and the fish is clearly tamer on day 7 than on day 1.
 */
describe('a week with a gentle owner', { timeout: 300_000 }, () => {
  const week = liveWeek(4, 'gentle');
  const first = week[0];
  const last = week[6];
  if (!first || !last) throw new Error('a week has seven days');

  it('trusts its owner more every few days', () => {
    expect(first.trust).toBeGreaterThan(0);
    expect(week[2]?.trust).toBeGreaterThan(0.3);
    expect(last.trust).toBeGreaterThan(0.6);
  });

  it('comes closer at the evening visit, and is not startled by it', () => {
    expect(last.visitDistance).toBeLessThan(first.visitDistance - 0.3);
    expect(last.visitDistance).toBeLessThan(1.2);
    expect(last.visitStartles).toBe(0);
  });

  it('begs at the glass in the second half of the week, never at first', () => {
    expect(first.begs).toBe(0);
    expect(week.slice(4).reduce((n, day) => n + day.begs, 0)).toBeGreaterThan(0);
  });

  it('waits up by the surface before dinner by the end of the week', () => {
    expect(last.waitingShare).toBeGreaterThan(0.5);
    // A quarter of an hour on one evening swings with chance; three evenings show the habit.
    const mean = (days: typeof week) =>
      days.reduce((sum, day) => sum + day.waitingShare, 0) / days.length;
    expect(mean(week.slice(4))).toBeGreaterThan(mean(week.slice(0, 3)) + 0.25);
  });

  it('has a bubble nest most evenings once it has settled in', () => {
    expect(nestDays(week.slice(2))).toBeGreaterThanOrEqual(3);
  });
});
