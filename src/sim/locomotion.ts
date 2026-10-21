import { approach, clamp, wrapAngle } from './math';
import type { FishTuning } from './tuning';
import { AXES, copyVec3, setVec3, type Vec3, vec3 } from './vec3';

/** Half-extents of the tank, centred on the origin (sim units, roughly metres). */
export interface TankBounds {
  readonly halfWidth: number;
  readonly halfHeight: number;
  readonly halfDepth: number;
}

export function halfExtent(bounds: TankBounds, axis: 'x' | 'y' | 'z'): number {
  return axis === 'x' ? bounds.halfWidth : axis === 'y' ? bounds.halfHeight : bounds.halfDepth;
}

/**
 * Where the fish is and how it is moving. Heading is yaw (about +y, 0 = facing +x, positive
 * turns toward -z, i.e. to the fish's left) and pitch (positive = nose up).
 */
export interface Kinematics {
  position: Vec3;
  velocity: Vec3;
  yaw: number;
  pitch: number;
  /** rad/s; positive = turning left. */
  yawRate: number;
  pitchRate: number;
}

export interface LocomotionCommand {
  desiredYaw: number;
  desiredPitch: number;
  /** Forward thrust, 0-1 of `maxThrustAccel`. */
  thrust: number;
  /** Turn-rate ceiling for this tick (rad/s); depends on the gait. */
  maxTurnRate: number;
  /** Angular acceleration limit for this tick (rad/s^2). */
  turnAccel: number;
  /** Extra drag (per second) from flared pectoral fins; how a hovering fish holds station. */
  brake: number;
  /** Backing up with the pectoral fins, 0-1 of `reverseAccel`; bettas can scull backwards slowly. */
  reverse: number;
  /** Pitch ceiling (rad) for this tick; defaults to `maxPitch`. Rising for a gulp of air or a pellet tilts further. */
  pitchLimit?: number;
  /** How close (BL) the body centre may come to the surface and the floor; default `skin`. */
  skinTop?: number;
  skinBottom?: number;
}

/** Anything solid in the water besides the glass; the body is kept out of it. */
export interface Solids {
  pushOut(position: Vec3, velocity: Vec3): void;
}

export function createKinematics(position: Readonly<Vec3>, yaw: number): Kinematics {
  return {
    position: copyVec3(vec3(), position),
    velocity: vec3(),
    yaw,
    pitch: 0,
    yawRate: 0,
    pitchRate: 0,
  };
}

export function copyKinematics(out: Kinematics, from: Readonly<Kinematics>): void {
  copyVec3(out.position, from.position);
  copyVec3(out.velocity, from.velocity);
  out.yaw = from.yaw;
  out.pitch = from.pitch;
  out.yawRate = from.yawRate;
  out.pitchRate = from.pitchRate;
}

export function forwardOf(yaw: number, pitch: number, out: Vec3): Vec3 {
  const cosPitch = Math.cos(pitch);
  return setVec3(out, cosPitch * Math.cos(yaw), Math.sin(pitch), -cosPitch * Math.sin(yaw));
}

export function speedOf(k: Readonly<Kinematics>): number {
  return Math.hypot(k.velocity.x, k.velocity.y, k.velocity.z);
}

/**
 * Next angular rate toward `error`: as fast as allowed, but never faster than it can brake to a
 * stop by the target, and never jumping more than `accel * dt` per tick. The braking curve is
 * taken at 80% because the rate only changes once per tick.
 */
function steerRate(
  rate: number,
  error: number,
  maxRate: number,
  accel: number,
  dtSec: number,
): number {
  const distance = Math.abs(error);
  const wanted =
    Math.sign(error) * Math.min(maxRate, 0.8 * Math.sqrt(2 * accel * distance), distance / dtSec);
  return approach(rate, wanted, accel * dtSec);
}

const forward = vec3();

/** Never closer than this (BL) to the surface or the floor, whatever the behavior allows. */
const HARD_SKIN = 0.1;
/** A fish left closer than its skin (a gulp of air just ended) eases back at this speed (BL/s). */
const SKIN_RECOVERY = 0.6;

/**
 * Surface and floor: behaviors may come closer than `skin` (to breathe, or lie on the sand).
 * When they stop asking, the body drifts back out instead of jumping to the usual limit.
 */
function keepVertical(
  k: Kinematics,
  command: Readonly<LocomotionCommand>,
  tuning: FishTuning,
  bounds: TankBounds,
  dtSec: number,
): void {
  const bl = tuning.bodyLength;
  const p = k.position;
  const v = k.velocity;
  const half = bounds.halfHeight;
  const hard = half - HARD_SKIN * bl;
  const upper = half - Math.max(command.skinTop ?? tuning.skin, HARD_SKIN) * bl;
  const lower = -half + Math.max(command.skinBottom ?? tuning.skin, HARD_SKIN) * bl;
  const recover = SKIN_RECOVERY * bl * dtSec;
  if (p.y > upper) {
    p.y = Math.min(p.y, hard) - Math.min(p.y - upper, recover);
    if (v.y > 0) v.y = 0;
  } else if (p.y < lower) {
    p.y = Math.max(p.y, -hard) + Math.min(lower - p.y, recover);
    if (v.y < 0) v.y = 0;
  }
}

/** Advances the body one tick: turn toward the command, push, drag, then keep inside the tank. */
export function stepLocomotion(
  k: Kinematics,
  command: Readonly<LocomotionCommand>,
  tuning: FishTuning,
  bounds: TankBounds,
  dtSec: number,
  solids?: Solids,
): void {
  const bl = tuning.bodyLength;
  const pitchLimit = command.pitchLimit ?? tuning.maxPitch;

  k.yawRate = steerRate(
    k.yawRate,
    wrapAngle(command.desiredYaw - k.yaw),
    command.maxTurnRate,
    command.turnAccel,
    dtSec,
  );
  k.yaw = wrapAngle(k.yaw + k.yawRate * dtSec);

  const desiredPitch = clamp(command.desiredPitch, -pitchLimit, pitchLimit);
  k.pitchRate = steerRate(
    k.pitchRate,
    desiredPitch - k.pitch,
    tuning.pitchRate,
    tuning.pitchAccel,
    dtSec,
  );
  const pitchBefore = k.pitch;
  k.pitch += k.pitchRate * dtSec;
  // Past the limit the pitch may only shrink: after a steep climb the nose eases back down
  // instead of snapping level when the limit drops back.
  if (Math.abs(k.pitch) > pitchLimit && Math.abs(k.pitch) > Math.abs(pitchBefore)) {
    const hard = Math.max(pitchLimit, Math.abs(pitchBefore));
    k.pitch = clamp(k.pitch, -hard, hard);
    k.pitchRate = 0;
  }

  forwardOf(k.yaw, k.pitch, forward);
  const v = k.velocity;
  const thrust = clamp(command.thrust, 0, 1) * tuning.maxThrustAccel * bl;
  let along = v.x * forward.x + v.y * forward.y + v.z * forward.z;
  const lateralKeep = Math.exp(-tuning.lateralDrag * dtSec);
  v.x = (v.x - along * forward.x) * lateralKeep;
  v.y = (v.y - along * forward.y) * lateralKeep;
  v.z = (v.z - along * forward.z) * lateralKeep;
  along += (thrust - clamp(command.reverse, 0, 1) * tuning.reverseAccel * bl) * dtSec;
  // Implicit drag: stable for any dt, and a glide decays smoothly toward rest.
  const dragRate = (tuning.quadraticDrag * Math.abs(along)) / bl + tuning.linearDrag;
  along /= 1 + dragRate * dtSec;
  v.x += along * forward.x;
  v.y += along * forward.y;
  v.z += along * forward.z;
  const brakeKeep = 1 / (1 + Math.max(command.brake, 0) * dtSec);
  v.x *= brakeKeep;
  v.y *= brakeKeep;
  v.z *= brakeKeep;

  const speed = Math.hypot(v.x, v.y, v.z);
  const maxSpeed = tuning.maxSpeed * bl;
  if (speed > maxSpeed) {
    const scale = maxSpeed / speed;
    v.x *= scale;
    v.y *= scale;
    v.z *= scale;
  }

  const p = k.position;
  p.x += v.x * dtSec;
  p.y += v.y * dtSec;
  p.z += v.z * dtSec;

  const skin = tuning.skin * bl;
  keepVertical(k, command, tuning, bounds, dtSec);
  for (const axis of AXES) {
    if (axis === 'y') continue;
    const limit = halfExtent(bounds, axis) - skin;
    if (p[axis] > limit) {
      p[axis] = limit;
      if (v[axis] > 0) v[axis] = 0;
    } else if (p[axis] < -limit) {
      p[axis] = -limit;
      if (v[axis] < 0) v[axis] = 0;
    }
  }
  solids?.pushOut(p, v);
}
