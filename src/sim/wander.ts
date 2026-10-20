import type { NoiseFunction2D } from 'simplex-noise';
import type { GaitRequest, GaitState } from './gait';
import { forwardOf, halfExtent, type Kinematics, speedOf, type TankBounds } from './locomotion';
import { clamp, smoothstep, TAU, wrapAngle } from './math';
import type { Rng } from './rng';
import { arriveSpeed, avoidWalls, headingOf, wallMarginFor } from './steering';
import type { FishTuning } from './tuning';
import {
  AXES,
  type Axis,
  copyVec3,
  distanceVec3,
  normalizeVec3,
  setVec3,
  type Vec3,
  vec3,
} from './vec3';

/**
 * Placeholder intents until Phase 2's utility AI: every few seconds the fish picks one of these
 * at random (from the seeded RNG) and steers to carry it out.
 */
export type IntentKind = 'explore' | 'hover' | 'look' | 'dash';

export const INTENT_KINDS: readonly IntentKind[] = ['explore', 'hover', 'look', 'dash'];

// Weights favour slow, calm intents; dashes are rare punctuation.
const INTENT_WEIGHTS: Readonly<Record<IntentKind, number>> = {
  explore: 0.42,
  hover: 0.28,
  look: 0.18,
  dash: 0.12,
};

export interface IntentState {
  kind: IntentKind;
  elapsed: number;
  /** Give up after this many seconds. */
  timeout: number;
  /** Destination (explore, dash), anchor (hover), or a point in the direction to face (look). */
  target: Vec3;
  /** Cruise speed for explore, BL/s. */
  speed: number;
  /** Heading to hold while hovering or looking. */
  yaw: number;
  pitch: number;
  /**
   * How briskly this intent turns (0-1), scaling turn rate and angular acceleration. Picked per
   * intent so no two turns look stamped from the same template.
   */
  vigor: number;
  /** dash: the burst has been requested. */
  launched: boolean;
  /** Finished; a new intent is picked on the next tick. */
  done: boolean;
}

export interface IntentContext {
  readonly rng: Rng;
  readonly noise: NoiseFunction2D;
  readonly timeSec: number;
  readonly bounds: TankBounds;
  readonly tuning: FishTuning;
}

export interface IntentOutput {
  desiredYaw: number;
  desiredPitch: number;
  vigor: number;
  request: GaitRequest;
}

// Noise lanes: unrelated rows of the same 2D noise field.
const LANE_WANDER_YAW = 11.3;
const LANE_WANDER_PITCH = 27.9;
const LANE_HOVER_YAW = 43.1;
const HOVER_DRIFT_RATE = 0.08;
const HOVER_DRIFT_YAW = 0.25;
/** Explore never asks for a climb steeper than this slope; pitch is limited anyway. */
const MAX_TARGET_SLOPE = 0.4;
/** A dash starts once the fish points this close (rad) to where it is going. */
const DASH_AIM = 0.3;
/**
 * Slowest deliberate swim (BL/s), just above the hover threshold. Arrive and wall slow-downs
 * stop here: below it the gait drops to a braking hover and the fish would stall short of its
 * goal. Also used while lining up a dash, so the turn gets the cruise turn rate.
 */
const CRAWL_SPEED = 0.35;
/** Minimum straight run (BL) a dash needs; otherwise the fish explores instead. */
const DASH_MIN_RUN = 2.5;
/** Turns larger than this (rad) are U-turns: they go round through open water. */
const U_TURN = 2;

export function createIntent(position: Readonly<Vec3>, yaw: number): IntentState {
  return {
    kind: 'hover',
    elapsed: 0,
    timeout: 1.5,
    target: copyVec3(vec3(), position),
    speed: 0,
    yaw,
    pitch: 0,
    vigor: 1,
    launched: false,
    done: false,
  };
}

function pickKind(previous: IntentKind, rng: Rng): IntentKind {
  let roll = rng();
  let kind: IntentKind = 'explore';
  for (const candidate of INTENT_KINDS) {
    if (roll < INTENT_WEIGHTS[candidate]) {
      kind = candidate;
      break;
    }
    roll -= INTENT_WEIGHTS[candidate];
  }
  // Two dashes or two look-arounds in a row read as nervous twitching.
  return kind === previous && kind !== 'explore' && kind !== 'hover' ? 'explore' : kind;
}

function comfortLimit(ctx: IntentContext, axis: Axis): number {
  return (halfExtent(ctx.bounds, axis) - wallMarginFor(ctx.bounds, axis, ctx.tuning)) * 0.8;
}

function pickExploreTarget(ctx: IntentContext, from: Readonly<Vec3>, out: Vec3): void {
  const bl = ctx.tuning.bodyLength;
  // A few tries for somewhere worth swimming to; the last one is used regardless.
  for (let attempt = 0; attempt < 6; attempt++) {
    for (const axis of AXES) out[axis] = (ctx.rng() * 2 - 1) * comfortLimit(ctx, axis);
    if (distanceVec3(out, from) >= 2.5 * bl) break;
  }
  const horizontal = Math.hypot(out.x - from.x, out.z - from.z);
  const climb = horizontal * MAX_TARGET_SLOPE;
  out.y = clamp(out.y, from.y - climb, from.y + climb);
}

const scratch = vec3();

/** Picks a straight run along the tank's long axis; returns false when there is no room. */
function pickDashTarget(ctx: IntentContext, body: Readonly<Kinematics>, out: Vec3): boolean {
  const { rng, tuning } = ctx;
  const bl = tuning.bodyLength;
  const run = (3.5 + rng() * 1.5) * bl;
  const limitX = comfortLimit(ctx, 'x');
  const roomRight = limitX - body.position.x;
  const roomLeft = body.position.x + limitX;
  const preferRight = rng() < 0.5;
  const goRight = preferRight
    ? roomRight >= run || roomRight >= roomLeft
    : roomLeft < run && roomRight > roomLeft;
  const room = goRight ? roomRight : roomLeft;
  if (room < DASH_MIN_RUN * bl) return false;
  const angle = (rng() * 2 - 1) * 0.45;
  const length = Math.min(run, room);
  setVec3(
    scratch,
    (goRight ? 1 : -1) * Math.cos(angle) * length,
    (rng() * 2 - 1) * 0.15 * length,
    Math.sin(angle) * length,
  );
  setVec3(
    out,
    body.position.x + scratch.x,
    clamp(body.position.y + scratch.y, -comfortLimit(ctx, 'y'), comfortLimit(ctx, 'y')),
    clamp(body.position.z + scratch.z, -comfortLimit(ctx, 'z'), comfortLimit(ctx, 'z')),
  );
  return true;
}

export function chooseIntent(
  intent: IntentState,
  ctx: IntentContext,
  body: Readonly<Kinematics>,
): void {
  const { rng, tuning } = ctx;
  let kind = pickKind(intent.kind, rng);
  if (kind === 'dash' && !pickDashTarget(ctx, body, intent.target)) kind = 'explore';

  intent.kind = kind;
  intent.elapsed = 0;
  intent.launched = false;
  intent.vigor = kind === 'dash' ? 1 : 0.5 + rng() * 0.5;
  intent.done = false;
  intent.yaw = body.yaw;
  intent.pitch = 0;
  intent.speed = 0;
  switch (kind) {
    case 'explore':
      pickExploreTarget(ctx, body.position, intent.target);
      intent.speed =
        tuning.cruiseSpeedMin + rng() * (tuning.cruiseSpeedMax - tuning.cruiseSpeedMin);
      intent.timeout = 30;
      break;
    case 'hover':
      copyVec3(intent.target, body.position);
      intent.timeout = 3 + rng() * 6;
      break;
    case 'look': {
      const side = rng() < 0.5 ? -1 : 1;
      intent.yaw = wrapAngle(body.yaw + side * (0.8 + rng() * 1.6));
      intent.pitch = (rng() - 0.5) * 0.3;
      forwardOf(intent.yaw, intent.pitch, scratch);
      const reach = 2 * tuning.bodyLength;
      setVec3(
        intent.target,
        body.position.x + scratch.x * reach,
        body.position.y + scratch.y * reach,
        body.position.z + scratch.z * reach,
      );
      intent.timeout = 6;
      break;
    }
    case 'dash':
      intent.timeout = 8;
      break;
  }
}

/** Horizontal distance from `position` to the tank wall along (dx, dz). */
function roomAlong(position: Readonly<Vec3>, dx: number, dz: number, bounds: TankBounds): number {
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
function turnThroughOpenWater(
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

const heading = { yaw: 0, pitch: 0 };
const desired = vec3();
const forward = vec3();
const wallPush = vec3();

/** Runs the current intent (picking a new one first if needed) and fills `out`. */
export function stepIntent(
  intent: IntentState,
  ctx: IntentContext,
  body: Readonly<Kinematics>,
  gait: Readonly<GaitState>,
  dtSec: number,
  out: IntentOutput,
): void {
  if (intent.done) chooseIntent(intent, ctx, body);
  intent.elapsed += dtSec;

  const { tuning, noise, timeSec } = ctx;
  const bl = tuning.bodyLength;
  const speed = speedOf(body);
  let wantSpeed = 0;
  let moving = false;
  out.request.burst = false;

  switch (intent.kind) {
    case 'explore': {
      setVec3(
        desired,
        intent.target.x - body.position.x,
        intent.target.y - body.position.y,
        intent.target.z - body.position.z,
      );
      const distance = normalizeVec3(desired) / bl;
      headingOf(desired, body.yaw, heading);
      // Wander: a slowly drifting offset from the straight line (the classic point on a circle
      // ahead of the fish), faded out near the target so arrive can land.
      const fade = clamp(distance / tuning.slowRadius, 0, 1);
      const t = timeSec * tuning.wanderRate;
      heading.yaw += noise(t, LANE_WANDER_YAW) * tuning.wanderYaw * fade;
      heading.pitch += noise(t, LANE_WANDER_PITCH) * tuning.wanderPitch * fade;
      wantSpeed = arriveSpeed(distance, intent.speed, tuning);
      moving = true;
      if (distance < tuning.arriveRadius || intent.elapsed >= intent.timeout) intent.done = true;
      break;
    }
    case 'hover':
      heading.yaw =
        intent.yaw + noise(timeSec * HOVER_DRIFT_RATE, LANE_HOVER_YAW) * HOVER_DRIFT_YAW;
      heading.pitch = intent.pitch;
      if (intent.elapsed >= intent.timeout) intent.done = true;
      break;
    case 'look': {
      heading.yaw = intent.yaw;
      heading.pitch = intent.pitch;
      const settled = Math.abs(wrapAngle(intent.yaw - body.yaw)) < 0.08 && intent.elapsed > 1.5;
      if (settled || intent.elapsed >= intent.timeout) intent.done = true;
      break;
    }
    case 'dash': {
      setVec3(
        desired,
        intent.target.x - body.position.x,
        intent.target.y - body.position.y,
        intent.target.z - body.position.z,
      );
      headingOf(desired, body.yaw, heading);
      const coasting = gait.name === 'burst' || gait.name === 'glide';
      if (intent.launched && !coasting) intent.done = true;
      const aimed = Math.abs(wrapAngle(heading.yaw - body.yaw)) < DASH_AIM;
      if (!intent.launched && aimed && (gait.name === 'hover' || gait.name === 'cruise')) {
        out.request.burst = true;
        intent.launched = true;
      }
      wantSpeed = intent.launched ? tuning.cruiseSpeedMin : CRAWL_SPEED;
      moving = true;
      if (intent.elapsed >= intent.timeout) intent.done = true;
      break;
    }
  }

  // A coasting fish still needs to miss the walls, whatever the intent wants.
  if (moving || gait.name === 'burst' || gait.name === 'glide') {
    forwardOf(body.yaw, body.pitch, forward);
    const urgency = avoidWalls(body.position, forward, speed, ctx.bounds, tuning, wallPush);
    if (urgency > 0) {
      forwardOf(heading.yaw, heading.pitch, desired);
      desired.x += wallPush.x * tuning.wallWeight;
      desired.y += wallPush.y * tuning.wallWeight;
      desired.z += wallPush.z * tuning.wallWeight;
      headingOf(desired, heading.yaw, heading);
      // Slow down near a wall: a tighter turning circle and more time to turn.
      wantSpeed *= 1 - 0.8 * urgency;
    }
    if (!intent.done) wantSpeed = Math.max(wantSpeed, CRAWL_SPEED);
    heading.yaw = turnThroughOpenWater(heading.yaw, body, ctx.bounds);
  }

  out.desiredYaw = heading.yaw;
  // Turn first, then climb or dive: fish rarely change depth in the middle of a big turn, and
  // doing both at once made every turn start with the same nose-up move.
  const turning = Math.abs(wrapAngle(heading.yaw - body.yaw));
  out.desiredPitch = heading.pitch * (1 - smoothstep(0.3, 1.2, turning));
  out.vigor = intent.vigor;
  out.request.speed = wantSpeed;
}
