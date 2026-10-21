import type { NoiseFunction2D } from 'simplex-noise';
import { clamp } from './math';
import type { Rng } from './rng';
import { setVec3, type Vec3, vec3 } from './vec3';

/**
 * Betta pellets: dropped through the surface, floating a few seconds, sinking slowly, then lying
 * on the sand until they are eaten or dissolve. A fixed pool, so nothing is allocated while
 * running.
 */
export type PelletStage = 'free' | 'falling' | 'floating' | 'sinking' | 'settled';

export interface Pellet {
  stage: PelletStage;
  position: Vec3;
  /** Seconds in the current stage. */
  age: number;
  /** How long this one floats before it sinks. */
  floatSec: number;
  /** Noise lane for its drift on the surface. */
  lane: number;
}

export interface FoodState {
  pellets: Pellet[];
  /** Pellets that are not free. */
  count: number;
}

export const PELLET_CAPACITY = 15;
export const PELLETS_PER_FEED = 3;
/** Uneaten pellets on the sand dissolve after this long (s); the renderer fades them out. */
export const SETTLED_SEC = 300;
/** Pellets enter the water from just above the surface. */
const DROP_HEIGHT = 0.04;
const FALL_SPEED = 0.6;
/** Sinking speed (sim units/s): about 0.25 BL/s, so a pellet takes ~25 s to reach the sand. */
const SINK_SPEED = 0.075;
const FLOAT_SEC_MIN = 3;
const FLOAT_SEC_MAX = 8;
/** Drift on the surface (sim units/s) and how far apart a pinch of pellets lands. */
const DRIFT_SPEED = 0.01;
const SCATTER = 0.05;
/** How far below the surface a floating pellet rides. */
const FLOAT_DEPTH = 0.008;

export function createFood(): FoodState {
  const pellets: Pellet[] = [];
  for (let i = 0; i < PELLET_CAPACITY; i++) {
    pellets.push({ stage: 'free', position: vec3(), age: 0, floatSec: 0, lane: i * 7.3 });
  }
  return { pellets, count: 0 };
}

export interface FoodWorld {
  readonly surfaceY: number;
  /** Height pellets come to rest at (the sand). */
  readonly bottomY: number;
  /** Pellets stay this far inside the glass (x, z half-extents). */
  readonly halfWidth: number;
  readonly halfDepth: number;
}

/**
 * Drops a pinch of pellets around (x, z) at the surface; returns how many fit in the pool.
 * The tank never holds more than PELLET_CAPACITY, so clicking on and on cannot fill it.
 */
export function dropFood(
  food: FoodState,
  x: number,
  z: number,
  world: FoodWorld,
  rng: Rng,
  count = PELLETS_PER_FEED,
): number {
  let dropped = 0;
  for (const pellet of food.pellets) {
    if (dropped >= count) break;
    if (pellet.stage !== 'free') continue;
    const px = clamp(x + (rng() * 2 - 1) * SCATTER, -world.halfWidth, world.halfWidth);
    const pz = clamp(z + (rng() * 2 - 1) * SCATTER, -world.halfDepth, world.halfDepth);
    setVec3(pellet.position, px, world.surfaceY + DROP_HEIGHT, pz);
    pellet.stage = 'falling';
    pellet.age = 0;
    pellet.floatSec = FLOAT_SEC_MIN + rng() * (FLOAT_SEC_MAX - FLOAT_SEC_MIN);
    dropped++;
  }
  food.count += dropped;
  return dropped;
}

export function removePellet(food: FoodState, pellet: Pellet): void {
  if (pellet.stage === 'free') return;
  pellet.stage = 'free';
  food.count -= 1;
}

export function clearFood(food: FoodState): void {
  for (const pellet of food.pellets) pellet.stage = 'free';
  food.count = 0;
}

function enter(pellet: Pellet, stage: PelletStage): void {
  pellet.stage = stage;
  pellet.age = 0;
}

export function stepFood(
  food: FoodState,
  world: FoodWorld,
  noise: NoiseFunction2D,
  timeSec: number,
  dtSec: number,
): void {
  for (const pellet of food.pellets) {
    if (pellet.stage === 'free') continue;
    pellet.age += dtSec;
    const p = pellet.position;
    switch (pellet.stage) {
      case 'falling':
        p.y -= FALL_SPEED * dtSec;
        if (p.y <= world.surfaceY - FLOAT_DEPTH) {
          p.y = world.surfaceY - FLOAT_DEPTH;
          enter(pellet, 'floating');
        }
        break;
      case 'floating':
        p.x += noise(timeSec * 0.2, pellet.lane) * DRIFT_SPEED * dtSec;
        p.z += noise(timeSec * 0.2, pellet.lane + 3.1) * DRIFT_SPEED * dtSec;
        if (pellet.age >= pellet.floatSec) enter(pellet, 'sinking');
        break;
      case 'sinking':
        p.y -= SINK_SPEED * dtSec;
        p.x += noise(timeSec * 0.3, pellet.lane) * DRIFT_SPEED * 0.5 * dtSec;
        if (p.y <= world.bottomY) {
          p.y = world.bottomY;
          enter(pellet, 'settled');
        }
        break;
      case 'settled':
        if (pellet.age >= SETTLED_SEC) removePellet(food, pellet);
        break;
    }
    p.x = clamp(p.x, -world.halfWidth, world.halfWidth);
    p.z = clamp(p.z, -world.halfDepth, world.halfDepth);
  }
}
