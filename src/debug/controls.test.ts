import { describe, expect, it } from 'vitest';
import { createWallClock } from '../platform/clock';
import { DEFAULT_TEMPERAMENT } from '../sim/temperament';
import { DEFAULT_MIND_TUNING } from '../sim/tuning';
import { createWorld } from '../sim/world';
import { SLIDERS, type TunableWorld } from './controls';

function tunable(seed: number): TunableWorld {
  const world = createWorld(seed);
  return { mindTuning: world.mindTuning, temperament: world.temperament, clock: createWallClock() };
}

describe('debug sliders', () => {
  it('write into the live world, start at the defaults and reset to them', () => {
    const world = tunable(1);
    for (const spec of SLIDERS) {
      const initial = spec.read(world);
      expect(initial).toBeGreaterThanOrEqual(spec.min);
      expect(initial).toBeLessThanOrEqual(spec.max);
      spec.write(world, spec.max);
      expect(spec.read(world)).toBe(spec.max);
      spec.reset(world);
      expect(spec.read(world)).toBe(initial);
    }
    expect(world.mindTuning).toEqual(DEFAULT_MIND_TUNING);
    expect(world.temperament).toEqual(DEFAULT_TEMPERAMENT);
  });

  it('never touch the shared defaults', () => {
    const world = tunable(2);
    for (const spec of SLIDERS) spec.write(world, spec.min);
    expect(createWorld(3).mindTuning).toEqual(DEFAULT_MIND_TUNING);
  });
});
