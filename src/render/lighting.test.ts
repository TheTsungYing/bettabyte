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
      for (const c of [
        l.top,
        l.water,
        l.waterTop,
        l.air,
        l.surface,
        l.hemiSky,
        l.causticColor,
        l.shaftColor,
      ]) {
        for (const v of [c.r, c.g, c.b]) {
          expect(v).toBeGreaterThanOrEqual(0);
          expect(v).toBeLessThanOrEqual(1);
        }
      }
    }
  });

  it('has no beams at night, only faint blue caustics and dimmer specks', () => {
    const day = lightingFor(1, 0, createLighting());
    const night = lightingFor(0, 0, createLighting());
    expect(night.shaft).toBe(0);
    expect(night.caustic).toBeGreaterThan(0);
    expect(night.caustic).toBeLessThan(day.caustic * 0.3);
    expect(night.causticColor.b).toBeGreaterThan(night.causticColor.r);
    expect(night.particles).toBeLessThan(day.particles);
  });

  it('turns the beams and caustics golden at dawn and dusk', () => {
    const day = lightingFor(1, 0, createLighting());
    const dusk = lightingFor(0.5, 1, createLighting());
    expect(dusk.shaft).toBeGreaterThan(0);
    const redness = (c: { r: number; b: number }) => c.r - c.b;
    expect(redness(dusk.shaftColor)).toBeGreaterThan(redness(day.shaftColor) + 0.2);
    expect(redness(dusk.causticColor)).toBeGreaterThan(redness(day.causticColor) + 0.15);
  });

  it('tints the water and its surface amber at dusk, not just darker', () => {
    const plain = lightingFor(0.5, 0, createLighting());
    const dusk = lightingFor(0.5, 1, createLighting());
    const amber = (c: { r: number; g: number; b: number }) => c.r - c.b;
    expect(amber(dusk.waterTop)).toBeGreaterThan(amber(plain.waterTop) + 0.05);
    expect(amber(dusk.surface)).toBeGreaterThan(amber(plain.surface) + 0.2);
    expect(dusk.glow.r).toBeGreaterThan(plain.glow.r);
    // The surface spans the top of the screen, where the desktop icons sit: warmer, not brighter.
    expect(luminance(dusk.surface)).toBeLessThanOrEqual(luminance(plain.surface) * 1.05);
  });
});
