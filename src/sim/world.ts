import { createNoise2D, type NoiseFunction2D } from 'simplex-noise';
import { createFish, type Fish, stepFish } from './fish';
import type { TankBounds } from './locomotion';
import { createRng, type Rng } from './rng';
import { DEFAULT_FISH_TUNING, type FishTuning } from './tuning';

export type { TankBounds } from './locomotion';
export type { Vec3 } from './vec3';

export interface SimInput {
  /** Pointer in normalized coordinates [-1, 1] (+y up), or null when unknown. */
  readonly pointer: { readonly x: number; readonly y: number } | null;
}

export interface World {
  readonly seed: number;
  readonly bounds: TankBounds;
  readonly tuning: FishTuning;
  readonly rng: Rng;
  readonly noise: NoiseFunction2D;
  tick: number;
  timeSec: number;
  /** Length of the latest step; renderers need it to interpolate with velocities. */
  dtSec: number;
  fish: Fish;
}

type DeepReadonly<T> = { readonly [K in keyof T]: DeepReadonly<T[K]> };

/** Read-only view handed to renderers and debug tools. */
export interface WorldView {
  readonly tick: number;
  readonly timeSec: number;
  readonly dtSec: number;
  readonly bounds: TankBounds;
  readonly tuning: FishTuning;
  readonly fish: DeepReadonly<Fish>;
}

export const DEFAULT_TANK_BOUNDS: TankBounds = { halfWidth: 1.6, halfHeight: 0.9, halfDepth: 0.6 };

export function createWorld(
  seed: number,
  bounds: TankBounds = DEFAULT_TANK_BOUNDS,
  tuning: FishTuning = DEFAULT_FISH_TUNING,
): World {
  const rng = createRng(seed);
  const noise = createNoise2D(rng);
  const fish = createFish({ rng, noise, timeSec: 0, bounds, tuning });
  return { seed, bounds, tuning, rng, noise, tick: 0, timeSec: 0, dtSec: 0, fish };
}

/** The fish ignores `input` until Phase 2 gives it senses; platform already supplies it. */
export function stepWorld(world: World, dtSec: number, _input: SimInput): void {
  if (!(dtSec > 0) || !Number.isFinite(dtSec)) return;
  world.tick += 1;
  world.timeSec += dtSec;
  world.dtSec = dtSec;
  stepFish(world.fish, world, dtSec);
}
