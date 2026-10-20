import { createNoise2D, type NoiseFunction2D } from 'simplex-noise';
import { createFish, type Fish, stepFish } from './fish';
import type { TankBounds } from './locomotion';
import type { PointerStimulus } from './perception';
import { createRng, type Rng } from './rng';
import { DEFAULT_TEMPERAMENT, type Temperament } from './temperament';
import {
  DEFAULT_FISH_TUNING,
  DEFAULT_MIND_TUNING,
  type FishTuning,
  type MindTuning,
} from './tuning';

export type { TankBounds } from './locomotion';
export type { Vec3 } from './vec3';

/**
 * Everything from outside the sim for one step. The platform projects the pointer onto the
 * front glass (tank coordinates) and measures how far it travelled since the previous step.
 */
export type SimInput = PointerStimulus;

export interface World {
  readonly seed: number;
  readonly bounds: TankBounds;
  readonly tuning: FishTuning;
  /** Mutable so the debug panel can tune it live; an input like the pointer. */
  readonly mindTuning: MindTuning;
  readonly temperament: Temperament;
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
  readonly mindTuning: Readonly<MindTuning>;
  readonly temperament: Readonly<Temperament>;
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
  const mindTuning = { ...DEFAULT_MIND_TUNING };
  const temperament = { ...DEFAULT_TEMPERAMENT };
  const fish = createFish({ rng, noise, timeSec: 0, bounds, tuning, mindTuning, temperament });
  return {
    seed,
    bounds,
    tuning,
    mindTuning,
    temperament,
    rng,
    noise,
    tick: 0,
    timeSec: 0,
    dtSec: 0,
    fish,
  };
}

export function stepWorld(world: World, dtSec: number, input: SimInput): void {
  if (!(dtSec > 0) || !Number.isFinite(dtSec)) return;
  world.tick += 1;
  world.timeSec += dtSec;
  world.dtSec = dtSec;
  stepFish(world.fish, world, input, dtSec);
}
