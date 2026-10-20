import { wrapAngle } from '../sim/math';

/**
 * Cubic Hermite between two sim ticks using their velocities, so a 10 Hz sim still draws curves
 * instead of a polyline. `dtSec` is the tick length; `t` in [0, 1].
 */
export function hermite(
  p0: number,
  v0: number,
  p1: number,
  v1: number,
  dtSec: number,
  t: number,
): number {
  const t2 = t * t;
  const t3 = t2 * t;
  return (
    (2 * t3 - 3 * t2 + 1) * p0 +
    (t3 - 2 * t2 + t) * dtSec * v0 +
    (-2 * t3 + 3 * t2) * p1 +
    (t3 - t2) * dtSec * v1
  );
}

/** Interpolates an angle the short way round. */
export function lerpAngle(from: number, to: number, t: number): number {
  return from + wrapAngle(to - from) * t;
}
