import { describe, expect, it } from 'vitest';
import { createRng } from './rng';

function take(seed: number, count: number): number[] {
  const rng = createRng(seed);
  return Array.from({ length: count }, () => rng());
}

describe('createRng', () => {
  it('produces the same sequence for the same seed', () => {
    expect(take(1234, 1000)).toEqual(take(1234, 1000));
  });

  it('produces different sequences for different seeds', () => {
    expect(take(1, 100)).not.toEqual(take(2, 100));
  });

  it('returns values in [0, 1)', () => {
    const rng = createRng(0xdeadbeef);
    for (let i = 0; i < 100_000; i++) {
      const value = rng();
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThan(1);
    }
  });
});
