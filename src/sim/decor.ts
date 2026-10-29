import type { TankBounds } from './locomotion';
import type { FishTuning } from './tuning';
import { setVec3, type Vec3, vec3 } from './vec3';

/**
 * Where the fish may lie down: on the hammock leaf, on one of the plant's broad leaves, or on
 * the sand beside the plant. `position` is the fish's centre when settled, `yaw` its heading.
 */
export type PerchKind = 'hammock' | 'plant' | 'sand';

export interface PerchSpot {
  readonly kind: PerchKind;
  readonly position: Readonly<Vec3>;
  readonly yaw: number;
  /** Obstacle the fish settles against; steering stops avoiding it for the last stretch. -1: none. */
  readonly obstacle: number;
}

/**
 * Steering sees each piece of decor as an axis-aligned ellipsoid: smaller than the leaves look,
 * so the fish can tuck in beside them.
 */
export interface Obstacle {
  readonly center: Readonly<Vec3>;
  readonly radii: Readonly<Vec3>;
  /** Index of the obstacle this one belongs to: a fish settling against that one ignores both. */
  readonly partOf?: number;
}

/** A broad leaf: blade centre, the direction it points (yaw, pitch), and its size (sim units). */
export interface Leaf {
  readonly center: Readonly<Vec3>;
  readonly yaw: number;
  readonly pitch: number;
  readonly length: number;
  readonly width: number;
}

export interface Decor {
  /** Water surface height; the space above it is air. */
  readonly surfaceY: number;
  /** Centre height of a fish lying on the sand. */
  readonly floorY: number;
  readonly obstacles: readonly Obstacle[];
  readonly perches: readonly PerchSpot[];
  /** Suction cup on the right glass and the leaf it holds. */
  readonly hammock: { readonly mount: Readonly<Vec3>; readonly leaf: Leaf };
  /** Plant clump, tied to the driftwood: where it roots and its leaves (the perch leaves first). */
  readonly plant: { readonly base: Readonly<Vec3>; readonly leaves: readonly Leaf[] };
}

export const OBSTACLE_HAMMOCK = 0;
export const OBSTACLE_PLANT = 1;
/** The driftwood the plant grows on: part of the plant for a fish settling against it. */
export const OBSTACLE_DRIFTWOOD = 2;

/** Perching fish float this far (BL) above their leaf. */
const LEAF_CLEARANCE = 0.22;

/**
 * The tank's fixed furnishings, in body lengths from the walls so they scale with the fish. The
 * hammock sits on the right because desktop icons usually cover the left edge of the screen;
 * the plant stands back-left, a quarter of the tank in from the wall, tied to a large piece of
 * driftwood: the tank's centrepiece, about a third of its width and half its height.
 */
export function createDecor(bounds: TankBounds, tuning: FishTuning): Decor {
  const bl = tuning.bodyLength;
  const { halfWidth: w, halfHeight: h, halfDepth: d } = bounds;
  const floorY = -h + 0.2 * bl;

  const hammockLeaf: Leaf = {
    center: vec3(w - 0.75 * bl, h - 0.9 * bl, -0.4 * d),
    yaw: 0,
    pitch: -0.08,
    length: 1.4 * bl,
    width: 0.75 * bl,
  };
  const mount = vec3(w, hammockLeaf.center.y + 0.15 * bl, hammockLeaf.center.z);

  const base = vec3(-w * 0.5, -h - 0.04, -d * 0.6);
  const at = (dx: number, y: number, dz: number) => vec3(base.x + dx * bl, -h + y * bl, dz * bl);
  // Perch leaves (low, middle, high) face the camera's side of the clump; fish lie along them.
  // No two the same size, as on a real plant.
  const perchLeaves: { leaf: Leaf; yaw: number }[] = [
    { leaf: leafUnder(at(-0.67, 0.47, -0.67), Math.PI, bl, 1.15 * bl, 0.7 * bl), yaw: Math.PI },
    { leaf: leafUnder(at(0.67, 1.0, -0.6), 0, bl, 1.25 * bl, 0.75 * bl), yaw: 0 },
    { leaf: leafUnder(at(-0.33, 1.5, -0.8), Math.PI, bl, 0.95 * bl, 0.65 * bl), yaw: Math.PI },
  ];
  const decorative: Leaf[] = [
    { center: at(0.33, 1.99, -1.55), yaw: 0.5, pitch: 0.64, length: 1.1 * bl, width: 0.5 * bl },
    { center: at(-0.78, 2.15, -1.48), yaw: 2.9, pitch: 0.45, length: 1.05 * bl, width: 0.5 * bl },
    // Points right, so its stalk comes up from the rhizome below without hooking round.
    { center: at(0.45, 0.85, -1.57), yaw: -0.11, pitch: 0.44, length: 1.0 * bl, width: 0.5 * bl },
    { center: at(0.5, 1.53, -1.23), yaw: -0.4, pitch: 0.61, length: 0.95 * bl, width: 0.45 * bl },
  ];

  const perches: PerchSpot[] = [
    {
      kind: 'hammock',
      position: vec3(
        hammockLeaf.center.x,
        hammockLeaf.center.y + LEAF_CLEARANCE * bl,
        hammockLeaf.center.z,
      ),
      yaw: 0,
      obstacle: OBSTACLE_HAMMOCK,
    },
    ...perchLeaves.map(
      ({ leaf, yaw }): PerchSpot => ({
        kind: 'plant',
        position: vec3(leaf.center.x, leaf.center.y + LEAF_CLEARANCE * bl, leaf.center.z),
        yaw,
        obstacle: OBSTACLE_PLANT,
      }),
    ),
    {
      kind: 'sand',
      position: vec3(base.x + 1.5 * bl, floorY, -0.4 * bl),
      yaw: 0,
      obstacle: -1,
    },
  ];

  return {
    surfaceY: h,
    floorY,
    obstacles: [
      {
        center: vec3(hammockLeaf.center.x, hammockLeaf.center.y - 0.05 * bl, hammockLeaf.center.z),
        radii: vec3(0.75 * bl, 0.12 * bl, 0.4 * bl),
      },
      {
        center: vec3(base.x, -h + 0.75 * bl, base.z - 0.1 * bl),
        radii: vec3(0.6 * bl, 0.85 * bl, 0.45 * bl),
      },
      // Wide, tall and deep toward the back; its front stays behind the perch leaves.
      {
        center: vec3(base.x - 0.25 * bl, -h + 1.9 * bl, base.z - 0.35 * bl),
        radii: vec3(2.35 * bl, 2.1 * bl, 0.7 * bl),
        partOf: OBSTACLE_PLANT,
      },
    ],
    perches,
    hammock: { mount, leaf: hammockLeaf },
    plant: { base, leaves: [...perchLeaves.map((p) => p.leaf), ...decorative] },
  };
}

/** A near-level leaf `length` long and `width` wide, its blade under a fish centred at `spot`. */
function leafUnder(spot: Vec3, yaw: number, bl: number, length: number, width: number): Leaf {
  return {
    center: vec3(spot.x, spot.y - LEAF_CLEARANCE * bl, spot.z),
    yaw,
    pitch: 0.06,
    length,
    width,
  };
}

/** Ellipsoid "radius" of `p`: below 1 inside, 1 on the surface. */
export function obstacleRadius(o: Obstacle, p: Readonly<Vec3>): number {
  return Math.hypot(
    (p.x - o.center.x) / o.radii.x,
    (p.y - o.center.y) / o.radii.y,
    (p.z - o.center.z) / o.radii.z,
  );
}

/** Rough distance (sim units) from `p` to the obstacle's surface; negative inside. */
export function obstacleGap(o: Obstacle, p: Readonly<Vec3>): number {
  const q = obstacleRadius(o, p);
  const toCentre = Math.hypot(p.x - o.center.x, p.y - o.center.y, p.z - o.center.z);
  return q > 1e-9 ? toCentre * (1 - 1 / q) : -Math.min(o.radii.x, o.radii.y, o.radii.z);
}

/** Outward direction from the obstacle at `p` (the ellipsoid's gradient), normalized into `out`. */
export function obstacleNormal(o: Obstacle, p: Readonly<Vec3>, out: Vec3): Vec3 {
  setVec3(
    out,
    (p.x - o.center.x) / (o.radii.x * o.radii.x),
    (p.y - o.center.y) / (o.radii.y * o.radii.y),
    (p.z - o.center.z) / (o.radii.z * o.radii.z),
  );
  const length = Math.hypot(out.x, out.y, out.z);
  if (length > 1e-9) setVec3(out, out.x / length, out.y / length, out.z / length);
  else setVec3(out, 0, 1, 0);
  return out;
}

/**
 * Distance (sim units) from `p` to the outline of obstacle `index` and the obstacles that are part
 * of it (the plant and its driftwood); negative inside.
 */
export function gapToGroup(decor: Decor, index: number, p: Readonly<Vec3>): number {
  let gap = Number.POSITIVE_INFINITY;
  decor.obstacles.forEach((o, i) => {
    if (i === index || o.partOf === index) gap = Math.min(gap, obstacleGap(o, p));
  });
  return gap;
}

/** True when `p` is within `pad` (sim units) of any obstacle. */
export function nearObstacle(decor: Decor, p: Readonly<Vec3>, pad: number): boolean {
  for (const o of decor.obstacles) if (obstacleGap(o, p) < pad) return true;
  return false;
}

const normal = vec3();

/**
 * Safety net, like the glass: a body centre that ends up inside an obstacle is put back on its
 * surface and loses the velocity that took it there.
 */
export function pushOutOfObstacles(decor: Decor, p: Vec3, v: Vec3): void {
  for (const o of decor.obstacles) {
    const q = obstacleRadius(o, p);
    if (q >= 1) continue;
    obstacleNormal(o, p, normal);
    if (q > 1e-6) {
      setVec3(
        p,
        o.center.x + (p.x - o.center.x) / q,
        o.center.y + (p.y - o.center.y) / q,
        o.center.z + (p.z - o.center.z) / q,
      );
    } else {
      setVec3(p, o.center.x, o.center.y + o.radii.y, o.center.z);
    }
    const into = v.x * normal.x + v.y * normal.y + v.z * normal.z;
    if (into < 0) setVec3(v, v.x - into * normal.x, v.y - into * normal.y, v.z - into * normal.z);
  }
}
