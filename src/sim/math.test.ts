import { describe, expect, it } from 'vitest';
import { approach, smoothingFactor, TAU, wrapAngle } from './math';

describe('wrapAngle', () => {
  it('maps any angle into [-PI, PI)', () => {
    for (const angle of [-10, -Math.PI, -1, 0, 1, Math.PI, 4, 100]) {
      const wrapped = wrapAngle(angle);
      expect(wrapped).toBeGreaterThanOrEqual(-Math.PI);
      expect(wrapped).toBeLessThan(Math.PI);
      expect(Math.cos(wrapped)).toBeCloseTo(Math.cos(angle));
      expect(Math.sin(wrapped)).toBeCloseTo(Math.sin(angle));
    }
    expect(wrapAngle(TAU + 0.5)).toBeCloseTo(0.5);
  });
});

describe('approach', () => {
  it('moves by at most maxDelta and lands exactly on the target', () => {
    expect(approach(0, 1, 0.25)).toBe(0.25);
    expect(approach(0, -1, 0.25)).toBe(-0.25);
    expect(approach(0.9, 1, 0.25)).toBe(1);
  });
});

describe('smoothingFactor', () => {
  it('is independent of how the time is split', () => {
    const once = smoothingFactor(3, 0.2);
    const half = smoothingFactor(3, 0.1);
    expect(1 - (1 - half) * (1 - half)).toBeCloseTo(once);
  });
});
