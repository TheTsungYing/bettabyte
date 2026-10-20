import { describe, expect, it } from 'vitest';
import { hermite, lerpAngle } from './interpolate';

describe('hermite', () => {
  it('passes through both ticks', () => {
    expect(hermite(1, 5, 3, -2, 0.1, 0)).toBe(1);
    expect(hermite(1, 5, 3, -2, 0.1, 1)).toBe(3);
  });

  it('is a straight line at constant velocity', () => {
    for (const t of [0.25, 0.5, 0.75]) expect(hermite(0, 2, 0.2, 2, 0.1, t)).toBeCloseTo(0.2 * t);
  });

  it('bulges along the starting velocity', () => {
    // Moving fast at the start and stopped at the end: more than halfway at t = 0.5.
    expect(hermite(0, 3, 0.15, 0, 0.1, 0.5)).toBeGreaterThan(0.075);
  });
});

describe('lerpAngle', () => {
  it('goes the short way round', () => {
    expect(lerpAngle(3, -3, 0.5)).toBeCloseTo(Math.PI);
    expect(lerpAngle(-0.5, 0.5, 0.5)).toBeCloseTo(0);
  });
});
