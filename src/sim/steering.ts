import { type Decor, obstacleGap, obstacleNormal } from './decor';
import { forwardOf, halfExtent, type Kinematics, speedOf, type TankBounds } from './locomotion';
import { clamp, TAU, wrapAngle } from './math';
import type { FishTuning } from './tuning';
import { AXES, type Axis, setVec3, type Vec3, vec3 } from './vec3';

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
  open: Readonly<KeepClearOptions> = NO_OPTIONS,
): number {
  const ahead = tuning.lookAhead * tuning.bodyLength + speed * tuning.lookAheadSec;
  setVec3(out, 0, 0, 0);
  let urgency = 0;
  for (const axis of AXES) {
    const half = halfExtent(bounds, axis);
    const margin = wallMarginFor(bounds, axis, tuning);
    const probe = position[axis] + forward[axis] * ahead;
    let fromBody = push(position[axis], half, margin);
    let fromProbe = push(probe, half, margin);
    // A destination by the glass (a perch on the hammock) opens that side's comfort zone.
    const reach = open.reach?.[axis];
    if (reach !== undefined && push(reach, half, margin) !== 0) {
      const side = Math.sign(push(reach, half, margin));
      if (Math.sign(fromBody) === side) fromBody = 0;
      if (Math.sign(fromProbe) === side) fromProbe = 0;
    }
    // The surface (going up for air) or the floor (lying on the sand) may be the destination.
    if (axis === 'y' && ((open.openTop && fromBody < 0) || (open.openBottom && fromBody > 0)))
      fromBody = 0;
    if (axis === 'y' && ((open.openTop && fromProbe < 0) || (open.openBottom && fromProbe > 0)))
      fromProbe = 0;
    out[axis] = fromBody + fromProbe;
    urgency = Math.max(urgency, Math.abs(fromBody), Math.abs(fromProbe));
  }
  return clamp(urgency, 0, 1);
}

/** Keep this far (BL) from the decor's outline. */
const OBSTACLE_MARGIN = 0.7;
const probePoint = vec3();
const away = vec3();

/**
 * Repulsion from the decor at the body and at a point ahead, like `avoidWalls`; adds into `out`
 * and returns the urgency. `ignore` is the obstacle the fish is settling against, if any.
 */
export function avoidObstacles(
  position: Readonly<Vec3>,
  forward: Readonly<Vec3>,
  speed: number,
  decor: Decor,
  ignore: number,
  tuning: FishTuning,
  out: Vec3,
): number {
  const bl = tuning.bodyLength;
  const margin = OBSTACLE_MARGIN * bl;
  const ahead = tuning.lookAhead * bl + speed * tuning.lookAheadSec;
  let urgency = 0;
  for (let i = 0; i < decor.obstacles.length; i++) {
    const o = decor.obstacles[i];
    if (!o || i === ignore || (o.partOf !== undefined && o.partOf === ignore)) continue;
    for (let k = 0; k < 2; k++) {
      setVec3(
        probePoint,
        position.x + forward.x * ahead * k,
        position.y + forward.y * ahead * k,
        position.z + forward.z * ahead * k,
      );
      const gap = obstacleGap(o, probePoint);
      if (gap >= margin) continue;
      const strength = Math.min((margin - gap) / margin, 1.5);
      obstacleNormal(o, probePoint, away);
      out.x += away.x * strength;
      out.y += away.y * strength;
      out.z += away.z * strength;
      urgency = Math.max(urgency, strength);
    }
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

/** Inner edge of the comfortable middle along one axis, with some slack for picking targets. */
export function comfortLimit(bounds: TankBounds, axis: Axis, tuning: FishTuning): number {
  return (halfExtent(bounds, axis) - wallMarginFor(bounds, axis, tuning)) * 0.8;
}

/** Clamps `point` into the comfortable middle of the tank, in place. */
export function clampToComfort(point: Vec3, bounds: TankBounds, tuning: FishTuning): Vec3 {
  for (const axis of AXES) {
    const limit = comfortLimit(bounds, axis, tuning);
    point[axis] = clamp(point[axis], -limit, limit);
  }
  return point;
}

/** Turns larger than this (rad) are U-turns: they go round through open water. */
const U_TURN = 2;

/** Horizontal distance from `position` to the tank wall along (dx, dz). */
export function roomAlong(
  position: Readonly<Vec3>,
  dx: number,
  dz: number,
  bounds: TankBounds,
): number {
  let room = Number.POSITIVE_INFINITY;
  if (dx > 1e-6) room = Math.min(room, (bounds.halfWidth - position.x) / dx);
  if (dx < -1e-6) room = Math.min(room, (-bounds.halfWidth - position.x) / dx);
  if (dz > 1e-6) room = Math.min(room, (bounds.halfDepth - position.z) / dz);
  if (dz < -1e-6) room = Math.min(room, (-bounds.halfDepth - position.z) / dz);
  return room;
}

/**
 * A U-turn sweeps a circle out to one side. The shortest way round may sweep toward the glass,
 * so turn toward whichever side (left or right of the fish) has more room.
 */
export function turnThroughOpenWater(
  desiredYaw: number,
  body: Readonly<Kinematics>,
  bounds: TankBounds,
): number {
  const turn = wrapAngle(desiredYaw - body.yaw);
  if (Math.abs(turn) < U_TURN) return desiredYaw;
  // The fish's left is its forward rotated +90 degrees about +y.
  const leftX = -Math.sin(body.yaw);
  const leftZ = -Math.cos(body.yaw);
  const roomLeft = roomAlong(body.position, leftX, leftZ, bounds);
  const roomRight = roomAlong(body.position, -leftX, -leftZ, bounds);
  const side = roomLeft >= roomRight ? 1 : -1;
  if (Math.sign(turn) === side) return desiredYaw;
  // Ask for less than half a turn so the controller cannot take the short way back.
  return body.yaw + side * Math.min(TAU - Math.abs(turn), U_TURN);
}

/**
 * Slowest deliberate swim (BL/s), just above the hover threshold. Arrive and wall slow-downs
 * stop here: below it the gait drops to a braking hover and the fish would stall short of its
 * goal.
 */
export const CRAWL_SPEED = 0.35;

export interface KeepClearOptions {
  /** Let the fish reach the surface (a gulp of air, a floating pellet). */
  readonly openTop?: boolean;
  /** Let the fish reach the floor (lying on the sand, picking at it). */
  readonly openBottom?: boolean;
  readonly decor?: Decor;
  /** Obstacle not to avoid (the one the fish is settling against); -1 for none. */
  readonly ignore?: number;
  /** Where the fish is heading, if that lies by the glass on purpose (a perch). */
  readonly reach?: Readonly<Vec3>;
}

export const NO_OPTIONS: KeepClearOptions = {};

const forward = vec3();
const wallPush = vec3();
const blended = vec3();

/**
 * Bends `heading` away from nearby walls and returns the speed to ask for. Every behavior goes
 * through here, so none of them can steer the fish into the glass. `active` is true while the
 * behavior wants to move (or the fish is still coasting); `finished` lets arrive stop short.
 */
export function keepClear(
  heading: { yaw: number; pitch: number },
  wantSpeed: number,
  active: boolean,
  finished: boolean,
  body: Readonly<Kinematics>,
  bounds: TankBounds,
  tuning: FishTuning,
  options: Readonly<KeepClearOptions> = NO_OPTIONS,
): number {
  if (!active) return wantSpeed;
  forwardOf(body.yaw, body.pitch, forward);
  const speed = speedOf(body);
  let urgency = avoidWalls(body.position, forward, speed, bounds, tuning, wallPush, options);
  if (options.decor) {
    urgency = Math.max(
      urgency,
      avoidObstacles(
        body.position,
        forward,
        speed,
        options.decor,
        options.ignore ?? -1,
        tuning,
        wallPush,
      ),
    );
  }
  let result = wantSpeed;
  if (urgency > 0) {
    forwardOf(heading.yaw, heading.pitch, blended);
    blended.x += wallPush.x * tuning.wallWeight;
    blended.y += wallPush.y * tuning.wallWeight;
    blended.z += wallPush.z * tuning.wallWeight;
    headingOf(blended, heading.yaw, heading);
    // Slow down near a wall: a tighter turning circle and more time to turn.
    result *= 1 - 0.8 * urgency;
  }
  if (!finished) result = Math.max(result, CRAWL_SPEED);
  heading.yaw = turnThroughOpenWater(heading.yaw, body, bounds);
  return result;
}

const behind = vec3();
/** Backing stops while the point half a body behind the centre is this close (BL) to a wall. */
const REVERSE_CLEARANCE = 0.3;

/**
 * How hard the fish may back up (0-1) without backing into the glass. Backing is slow pectoral
 * sculling and wall steering only looks ahead, so it is checked separately. The check is
 * against the glass itself, not the comfort zone: the tank is shallow front to back, and a fish
 * facing the front glass would otherwise never be allowed to back off.
 */
export function safeReverse(
  reverse: number,
  body: Readonly<Kinematics>,
  bounds: TankBounds,
  tuning: FishTuning,
): number {
  if (reverse <= 0) return 0;
  const bl = tuning.bodyLength;
  forwardOf(body.yaw, body.pitch, forward);
  const reach = 0.5 * bl;
  setVec3(
    behind,
    body.position.x - forward.x * reach,
    body.position.y - forward.y * reach,
    body.position.z - forward.z * reach,
  );
  const keep = (tuning.skin + REVERSE_CLEARANCE) * bl;
  for (const axis of AXES) {
    if (Math.abs(behind[axis]) > halfExtent(bounds, axis) - keep) return 0;
  }
  return reverse;
}
