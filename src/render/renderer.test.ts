import { describe, expect, it } from 'vitest';
import { computePixelRatio, MAX_DEVICE_PIXEL_RATIO } from './renderer';

describe('computePixelRatio', () => {
  it('caps the device pixel ratio before applying render scale', () => {
    expect(computePixelRatio(1, 1)).toBe(1);
    expect(computePixelRatio(3, 1)).toBe(MAX_DEVICE_PIXEL_RATIO);
    expect(computePixelRatio(3, 0.5)).toBe(MAX_DEVICE_PIXEL_RATIO * 0.5);
    expect(computePixelRatio(1.5, 0.8)).toBeCloseTo(1.2);
  });

  it('falls back to 1 for invalid device pixel ratios', () => {
    expect(computePixelRatio(Number.NaN, 1)).toBe(1);
    expect(computePixelRatio(0, 1)).toBe(1);
  });
});
