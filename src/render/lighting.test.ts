import { describe, expect, it } from 'vitest';
import { createLighting, lightingFor, luminance } from './lighting';

describe('lightingFor', () => {
  it('dims to moonlight, about a quarter of the day, and cooler', () => {
    const day = lightingFor(1, 0, createLighting());
    const night = lightingFor(0, 0, createLighting());
    const ratio = night.topIntensity / day.topIntensity;
    expect(ratio).toBeGreaterThan(0.2);
    expect(ratio).toBeLessThan(0.3);
    expect(luminance(night.water)).toBeLessThan(luminance(day.water));
    expect(night.top.b).toBeGreaterThan(night.top.r);
  });

  it('warms the light only while it changes', () => {
    const plain = lightingFor(0.5, 0, createLighting());
    const warm = lightingFor(0.5, 1, createLighting());
    expect(warm.top.r - warm.top.b).toBeGreaterThan(plain.top.r - plain.top.b);
  });

  it('keeps every colour component in range', () => {
    for (const level of [0, 0.3, 1]) {
      const l = lightingFor(level, 1, createLighting());
      for (const c of [l.top, l.water, l.waterTop, l.air, l.surface, l.hemiSky]) {
        for (const v of [c.r, c.g, c.b]) {
          expect(v).toBeGreaterThanOrEqual(0);
          expect(v).toBeLessThanOrEqual(1);
        }
      }
    }
  });
});
