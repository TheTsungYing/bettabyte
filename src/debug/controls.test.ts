import { describe, expect, it } from 'vitest';
import { createWallClock } from '../platform/clock';
import { DEFAULT_MIND_TUNING } from '../sim/tuning';
import { createWorld } from '../sim/world';
import { noteTrust, SLIDERS, type TunableWorld } from './controls';

function tunable(seed: number): TunableWorld {
  const world = createWorld(seed);
  world.fish.memory.trust = 0.3;
  noteTrust(world.fish.memory);
  return {
    mindTuning: world.mindTuning,
    temperament: world.temperament,
    born: { ...world.temperament },
    memory: world.fish.memory,
    clock: createWallClock(),
  };
}

describe('debug sliders', () => {
  it('write into the live world, start at the fish as it is and reset to that', () => {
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
    expect(world.temperament).toEqual(world.born);
    expect(world.memory.trust).toBe(0.3);
  });

  it('never touch the shared defaults', () => {
    const world = tunable(2);
    for (const spec of SLIDERS) spec.write(world, spec.min);
    expect(createWorld(3).mindTuning).toEqual(DEFAULT_MIND_TUNING);
  });
});
