import { clamp } from '../../sim/math';

/** Joints along the body (snout to peduncle); the shader interpolates between them. */
export const SPINE_JOINTS = 12;
/** Floats per joint in the uniform array: model x, model z, yaw relative to the head frame, unused. */
export const SPINE_STRIDE = 4;

/**
 * How far back in time each part of the body looks for its heading. Following the swum path
 * exactly would make a slow fish coil up, so the delay is capped per body length.
 */
const LAG_SEC_PER_BL = 0.5;
/** Largest turn-bend (rad) per body length, measured from the head. */
const MAX_BEND_PER_BL = 2.2;
/** Body wave as an angle (rad): base + slope * u at full tail amplitude; 0.8 waves per BL. */
const WAVE_BASE = 0.04;
const WAVE_SLOPE = 0.5;
const WAVE_K = 2 * Math.PI * 0.8;

export interface SpineParams {
  /** Unwrapped yaw per sim tick, newest first. */
  yawHistory: readonly number[];
  /** Progress from the previous tick to the latest one, [0, 1]. */
  alpha: number;
  dtSec: number;
  /** Current speed, BL/s. */
  speed: number;
  tailPhase: number;
  tailAmplitude: number;
  /** Extra delay (s) and wave phase delay (rad): fin rims follow the body a little late. */
  extraLagSec: number;
  phaseLag: number;
  /** Body coordinate of the model origin (the sim position). */
  pivot: number;
}

const angles = new Float64Array(SPINE_JOINTS + 1);

function sample(history: readonly number[], i: number): number {
  const last = history.length - 1;
  // One tick into the future is extrapolated so the newest interval has a neighbour too.
  if (i < 0) return 2 * (history[0] ?? 0) - (history[1] ?? 0);
  return history[Math.min(i, last)] ?? 0;
}

/**
 * Unwrapped yaw `ticksAgo` ticks before the latest one, on a Catmull-Rom curve through the
 * history. Linear interpolation made the turn rate jump every sim tick, which showed as a
 * stutter in fast turns.
 */
export function yawAt(history: readonly number[], ticksAgo: number): number {
  const last = history.length - 1;
  const x = clamp(ticksAgo, 0, last);
  const i = Math.min(Math.floor(x), last - 1);
  const t = x - i;
  const p0 = sample(history, i - 1);
  const p1 = sample(history, i);
  const p2 = sample(history, i + 1);
  const p3 = sample(history, i + 2);
  const t2 = t * t;
  const t3 = t2 * t;
  return (
    0.5 *
    (2 * p1 +
      (-p0 + p2) * t +
      (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 +
      (-p0 + 3 * p1 - 3 * p2 + p3) * t3)
  );
}

/** Smoothed yaw and turn rate (rad/s, positive = left) at render time. */
export function headingAt(
  history: readonly number[],
  alpha: number,
  dtSec: number,
  out: { yaw: number; rate: number },
): void {
  const now = 1 - clamp(alpha, 0, 1);
  out.yaw = yawAt(history, now);
  const step = 0.25;
  out.rate = (out.yaw - yawAt(history, now + step)) / (step * (dtSec > 0 ? dtSec : 0.1));
}

/**
 * Lays the body out as joints of fixed length, each pointing where the head pointed a moment
 * ago plus the travelling tail wave. Built by walking the angles from the snout, so the body
 * keeps its length however hard it bends. Writes (x, z, angle) per joint in model space, with
 * the pivot at the origin and the head facing +x.
 */
export function computeSpine(out: Float32Array, p: SpineParams): Float32Array {
  const now = 1 - clamp(p.alpha, 0, 1);
  const headYaw = yawAt(p.yawHistory, now);
  const ticksPerSec = p.dtSec > 0 ? 1 / p.dtSec : 10;
  const speed = Math.max(p.speed, 0.05);
  for (let j = 0; j <= SPINE_JOINTS; j++) {
    const u = j / SPINE_JOINTS;
    const lagSec = Math.min(u / speed, LAG_SEC_PER_BL * u) + p.extraLagSec * u;
    const turn = yawAt(p.yawHistory, now + lagSec * ticksPerSec) - headYaw;
    const limit = MAX_BEND_PER_BL * u;
    const wave =
      p.tailAmplitude *
      (WAVE_BASE + WAVE_SLOPE * u) *
      Math.sin(p.tailPhase - p.phaseLag * u - WAVE_K * u);
    angles[j] = clamp(turn, -limit, limit) + wave;
  }

  const seg = 1 / SPINE_JOINTS;
  let x = 0;
  let z = 0;
  for (let j = 0; j <= SPINE_JOINTS; j++) {
    const o = j * SPINE_STRIDE;
    out[o] = x;
    out[o + 1] = z;
    out[o + 2] = angles[j] ?? 0;
    out[o + 3] = 0;
    if (j < SPINE_JOINTS) {
      // Each segment points along the mean of its two joint angles, toward the tail.
      const mid = ((angles[j] ?? 0) + (angles[j + 1] ?? 0)) / 2;
      x -= Math.cos(mid) * seg;
      z += Math.sin(mid) * seg;
    }
  }

  // Shift so the pivot joint sits at the model origin.
  const k = clamp(p.pivot, 0, 1) * SPINE_JOINTS;
  const i = Math.min(Math.floor(k), SPINE_JOINTS - 1);
  const t = k - i;
  const a = i * SPINE_STRIDE;
  const b = a + SPINE_STRIDE;
  const px = (out[a] ?? 0) * (1 - t) + (out[b] ?? 0) * t;
  const pz = (out[a + 1] ?? 0) * (1 - t) + (out[b + 1] ?? 0) * t;
  for (let j = 0; j <= SPINE_JOINTS; j++) {
    out[j * SPINE_STRIDE] -= px;
    out[j * SPINE_STRIDE + 1] -= pz;
  }
  return out;
}

export function createSpineBuffer(): Float32Array {
  return new Float32Array((SPINE_JOINTS + 1) * SPINE_STRIDE);
}
