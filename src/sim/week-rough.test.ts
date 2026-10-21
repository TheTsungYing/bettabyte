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

  it('distrusts its owner by the end of the week', () => {
    expect(last.trust).toBeLessThan(0);
    expect(last.trust).toBeLessThan(first.trust);
  });

  it('keeps further back at the evening visit, even when it is gentle', () => {
    expect(last.visitDistance).toBeGreaterThan(first.visitDistance);
    expect(last.visitDistance).toBeGreaterThan(1.8);
  });

  it('spends more of its day near the plant, never begs and hardly builds a nest', () => {
    expect(last.nearPlantShare).toBeGreaterThan(first.nearPlantShare);
    expect(week.reduce((n, day) => n + day.begs, 0)).toBe(0);
    expect(nestDays(week)).toBeLessThanOrEqual(1);
  });
});
