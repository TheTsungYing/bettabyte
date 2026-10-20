import { halfExtent, type TankBounds } from './locomotion';
import { clamp } from './math';
import type { FishTuning } from './tuning';
import { AXES, type Axis, setVec3, type Vec3 } from './vec3';

/**
 * Wall comfort zone for one axis: the configured margin, capped so the middle stays free. Floor
 * and surface get a thinner zone because limited pitch makes the fish approach them slowly.
 */
export function wallMarginFor(bounds: TankBounds, axis: Axis, tuning: FishTuning): number {
  const vertical = axis === 'y' ? Math.max(Math.sin(tuning.maxPitch), 0.5) : 1;
  const margin = tuning.wallMargin * tuning.bodyLength * vertical;
  return Math.min(margin, halfExtent(bounds, axis) * 0.5);
}

function push(coordinate: number, half: number, margin: number): number {
  const inner = half - margin;
  if (coordinate > inner) return -Math.min((coordinate - inner) / margin, 1.5);
  if (coordinate < -inner) return Math.min((-inner - coordinate) / margin, 1.5);
  return 0;
}

/**
 * Repulsion from the walls near the body and near a point a little ahead of it, growing with how
 * deep the point sits in the comfort zone. Writes the push into `out` and returns
 * its urgency in [0, 1] (1 = pressed against the wall).
 */
export function avoidWalls(
  position: Readonly<Vec3>,
  forward: Readonly<Vec3>,
  speed: number,
  bounds: TankBounds,
  tuning: FishTuning,
  out: Vec3,
): number {
  const ahead = tuning.lookAhead * tuning.bodyLength + speed * tuning.lookAheadSec;
  setVec3(out, 0, 0, 0);
  let urgency = 0;
  for (const axis of AXES) {
    const half = halfExtent(bounds, axis);
    const margin = wallMarginFor(bounds, axis, tuning);
    const probe = position[axis] + forward[axis] * ahead;
    const fromBody = push(position[axis], half, margin);
    const fromProbe = push(probe, half, margin);
    out[axis] = fromBody + fromProbe;
    urgency = Math.max(urgency, Math.abs(fromBody), Math.abs(fromProbe));
  }
  return clamp(urgency, 0, 1);
}

/** Arrive: full cruise speed far away, easing to zero across `slowRadius`. Speeds in BL/s. */
export function arriveSpeed(distanceBl: number, cruiseSpeed: number, tuning: FishTuning): number {
  return cruiseSpeed * clamp(distanceBl / tuning.slowRadius, 0, 1);
}

/** Yaw/pitch of a direction (same convention as `forwardOf`); keeps `fallbackYaw` if vertical. */
export function headingOf(
  direction: Readonly<Vec3>,
  fallbackYaw: number,
  out: { yaw: number; pitch: number },
): void {
  const horizontal = Math.hypot(direction.x, direction.z);
  out.yaw = horizontal > 1e-6 ? Math.atan2(-direction.z, direction.x) : fallbackYaw;
  out.pitch = Math.atan2(direction.y, horizontal);
}

/** True when `point` lies inside the tank shrunk by each axis' wall margin. */
export function isComfortable(
  point: Readonly<Vec3>,
  bounds: TankBounds,
  tuning: FishTuning,
): boolean {
  for (const axis of AXES) {
    const limit = halfExtent(bounds, axis) - wallMarginFor(bounds, axis, tuning);
    if (Math.abs(point[axis]) > limit) return false;
  }
  return true;
}
