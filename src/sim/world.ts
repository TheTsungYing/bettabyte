import { createNoise2D, type NoiseFunction2D } from 'simplex-noise';
import { clamp } from './math';
import { createRng } from './rng';

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

/** Half-extents of the tank, centred on the origin (sim units, roughly metres). */
export interface TankBounds {
  readonly halfWidth: number;
  readonly halfHeight: number;
  readonly halfDepth: number;
}

export interface SimInput {
  /** Pointer in normalized coordinates [-1, 1] (+y up), or null when unknown. */
  readonly pointer: { readonly x: number; readonly y: number } | null;
}

export interface Fish {
  position: Vec3;
  /** Position before the latest step; renderers interpolate prevPosition -> position. */
  prevPosition: Vec3;
}

export interface World {
  readonly seed: number;
  readonly bounds: TankBounds;
  readonly noise: NoiseFunction2D;
  tick: number;
  timeSec: number;
  fish: Fish;
}

/** Read-only view handed to renderers and debug tools. */
export interface WorldView {
  readonly tick: number;
  readonly timeSec: number;
  readonly bounds: TankBounds;
  readonly fish: {
    readonly position: Readonly<Vec3>;
    readonly prevPosition: Readonly<Vec3>;
  };
}

export const DEFAULT_TANK_BOUNDS: TankBounds = { halfWidth: 1.6, halfHeight: 0.9, halfDepth: 0.5 };

// Placeholder wander tuning; Phase 1 replaces this with the real fish brain.
const WANDER_FREQUENCY = 0.08;
const WANDER_REACH = 0.85;
const POINTER_PULL = 0.25;
const FOLLOW_RATE = 1.5;
const LANE_Y = 31.7;
const LANE_Z = 63.1;

export function createWorld(seed: number, bounds: TankBounds = DEFAULT_TANK_BOUNDS): World {
  const rng = createRng(seed);
  const noise = createNoise2D(rng);
  const start: Vec3 = {
    x: (rng() * 2 - 1) * bounds.halfWidth * 0.5,
    y: (rng() * 2 - 1) * bounds.halfHeight * 0.5,
    z: (rng() * 2 - 1) * bounds.halfDepth * 0.5,
  };
  return {
    seed,
    bounds,
    noise,
    tick: 0,
    timeSec: 0,
    fish: { position: { ...start }, prevPosition: { ...start } },
  };
}

export function stepWorld(world: World, dtSec: number, input: SimInput): void {
  if (!(dtSec > 0) || !Number.isFinite(dtSec)) return;
  const { bounds, fish, noise } = world;

  world.tick += 1;
  world.timeSec += dtSec;

  const t = world.timeSec * WANDER_FREQUENCY;
  let targetX = noise(t, 0) * bounds.halfWidth * WANDER_REACH;
  let targetY = noise(t, LANE_Y) * bounds.halfHeight * WANDER_REACH;
  const targetZ = noise(t, LANE_Z) * bounds.halfDepth * WANDER_REACH;

  const pointer = input.pointer;
  if (pointer && Number.isFinite(pointer.x) && Number.isFinite(pointer.y)) {
    targetX += (clamp(pointer.x, -1, 1) * bounds.halfWidth - targetX) * POINTER_PULL;
    targetY += (clamp(pointer.y, -1, 1) * bounds.halfHeight - targetY) * POINTER_PULL;
  }

  const follow = 1 - Math.exp(-FOLLOW_RATE * dtSec);
  const p = fish.position;
  fish.prevPosition.x = p.x;
  fish.prevPosition.y = p.y;
  fish.prevPosition.z = p.z;
  p.x = clamp(p.x + (targetX - p.x) * follow, -bounds.halfWidth, bounds.halfWidth);
  p.y = clamp(p.y + (targetY - p.y) * follow, -bounds.halfHeight, bounds.halfHeight);
  p.z = clamp(p.z + (targetZ - p.z) * follow, -bounds.halfDepth, bounds.halfDepth);
}
