import type { Decor } from './decor';
import type { TankBounds } from './locomotion';
import { clamp } from './math';
import { NEVER } from './memory';
import { wallMarginFor } from './steering';
import type { FishTuning } from './tuning';
import { type Vec3, vec3 } from './vec3';

/**
 * The bubble nest: a raft of small bubbles the fish blows at the surface when it feels safe,
 * in the corner above the hammock leaf. The sim only knows how big it is; the bubbles' layout
 * is fixed (the renderer shows the first N), so the nest survives a restart and replays.
 */
export interface Nest {
  /** 0 = no nest, 1 = a full raft (NEST_BUBBLES bubbles). */
  size: number;
  /** Local clock (s) when the fish last worked on it. */
  tendedClock: number;
  /** Centre of the raft, on the surface. */
  readonly centre: Readonly<Vec3>;
  /** Where the fish holds itself to blow bubbles into the raft. */
  readonly station: Readonly<Vec3>;
}

export const NEST_BUBBLES = 140;
/** Radius (BL) of a full raft. */
export const NEST_RADIUS = 0.75;
/** An untended full nest is gone after this long (s): a day and a half. */
const NEST_LIFE_SEC = 36 * 3600;
/** Below this the nest counts as gone; a new one starts from scratch. */
export const NEST_GONE = 0.02;

export function createNest(decor: Decor, bounds: TankBounds, tuning: FishTuning): Nest {
  const bl = tuning.bodyLength;
  const leaf = decor.hammock.leaf;
  // Over the front half of the leaf, so the fish can reach it without going under the leaf.
  const centre = vec3(leaf.center.x - 0.1 * bl, decor.surfaceY, leaf.center.z + 0.35 * bl);
  const station = vec3(
    Math.min(centre.x - 0.35 * bl, bounds.halfWidth - wallMarginFor(bounds, 'x', tuning)),
    decor.surfaceY - 0.3 * bl,
    centre.z + 0.55 * bl,
  );
  return { size: 0, tendedClock: NEVER, centre, station };
}

/** Bubbles shown for a nest of `size`. */
export function nestBubbles(size: number): number {
  return Math.round(clamp(size, 0, 1) * NEST_BUBBLES);
}

export function hasNest(nest: Readonly<Nest>): boolean {
  return nest.size > NEST_GONE;
}

/** The fish blew some bubbles into the raft. */
export function growNest(nest: Nest, amount: number): void {
  nest.size = clamp(nest.size + amount, 0, 1);
}

/** Bubbles burst steadily; a nest nobody tends is gone in a day and a half. */
export function stepNest(nest: Nest, dtSec: number): void {
  if (nest.size > 0) nest.size = Math.max(nest.size - dtSec / NEST_LIFE_SEC, 0);
}

export function resetNest(nest: Nest): void {
  nest.size = 0;
  nest.tendedClock = NEVER;
}
