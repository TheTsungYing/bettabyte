import {
  ATTEND_PITCH,
  type BehaviorContext,
  type BehaviorState,
  type Drive,
  headFor,
  nextStage,
  yawToward,
} from './behavior-kit';
import { OBSTACLE_HAMMOCK } from './decor';
import { forwardOf } from './locomotion';
import { clamp, lerp, smoothingFactor, smoothstep, TAU } from './math';
import { tameness } from './memory';
import { gulpAir } from './mind';
import { growNest, hasNest } from './nest';
import { MOUTH_AHEAD } from './perception';
import { arriveSpeed, CRAWL_SPEED, comfortLimit } from './steering';
import { setVec3, vec3 } from './vec3';

/*
 * What a fish does because of its owner and its own ease: begging at the glass for food, and
 * blowing a bubble nest when it feels safe. Both follow the habits' pattern (a start that picks
 * where to go, a step that goes there and does it) and drive the body from the sim, so the
 * fish's renderer needs nothing new.
 */

// --- Begging ----------------------------------------------------------------------------------

/** Trust where begging starts, and where it is in full swing (about days 3 and 5 of good care). */
const BEG_TRUST_FROM = 0.38;
const BEG_TRUST_FULL = 0.55;
/** After begging in vain, this long (s) before the next try. */
export const BEG_COOLDOWN_SEC = 600;
/** The fish hangs this far (BL) inside the front glass, in front of the pointer. */
const BEG_FRONT = 0.8;
/** It stays at least this far (BL) below the surface while it bobs. */
const BEG_BELOW_SURFACE = 0.8;
/** The dance: up and down once a second, the anchor swinging this far (BL) either way. */
const BOB_HZ = 1;
const BOB_REACH = 0.4;
const BEG_PULL = 5;
/** A dart to the side: how far (BL), how long (s), and how often it may come (s). */
const DART_REACH = 0.5;
const DART_SEC = 0.6;
const DART_EVERY_MIN = 2;
const DART_EVERY_MAX = 4;
/** How fast (per second) the dance follows the pointer along the glass. */
const BEG_FOLLOW_RATE = 1.2;
/** Give up when the owner has not been seen for this long (s). */
const BEG_LOST_SEC = 3;

/**
 * How much the fish wants to beg right now, 0-1: only a tame fish, only while it can see a
 * gentle owner, and only when it has some appetite or a meal is due. A pointer held over the
 * water (where food comes from) makes it surer. Greedy fish start begging on a fuller belly.
 */
export function begUrge(ctx: BehaviorContext): number {
  const { memory: m, perception: p, mind, temperament: t, decor, tuning } = ctx;
  if (p.food >= 0 || m.begCooldownSec > 0 || p.sense !== 'seen' || !p.present) return 0;
  const tame = smoothstep(BEG_TRUST_FROM, BEG_TRUST_FULL, m.trust);
  if (tame <= 0) return 0;
  const gentle = 1 - smoothstep(2, 5, p.pointerSpeed);
  const greed = (t.appetite - 0.5) * 0.3;
  const hungry = smoothstep(0.25 - greed, 0.5 - greed, mind.hunger);
  const peckish = smoothstep(0.08, 0.25, mind.hunger);
  const overWater = p.pointer.y >= decor.surfaceY - 0.15 * tuning.bodyLength ? peckish : 0;
  return tame * gentle * Math.max(hungry, m.waiting * peckish, overWater);
}

/** In front of the owner's pointer, a little inside the glass and below the surface. */
function begSpot(ctx: BehaviorContext, out: { x: number; y: number; z: number }): void {
  const { perception: p, bounds, tuning, decor } = ctx;
  const bl = tuning.bodyLength;
  const source = p.sense === 'seen' ? p.pointer : p.lastKnown;
  const limitX = comfortLimit(bounds, 'x', tuning);
  const limitY = comfortLimit(bounds, 'y', tuning);
  out.x = clamp(source.x, -limitX, limitX);
  out.y = clamp(source.y, -limitY, decor.surfaceY - BEG_BELOW_SURFACE * bl);
  out.z = bounds.halfDepth - BEG_FRONT * bl;
}

const spot = vec3();

export function startBeg(state: BehaviorState, ctx: BehaviorContext): void {
  const { rng } = ctx;
  begSpot(ctx, state.target);
  state.speed = 0.9;
  // How long to dance before giving up on food.
  state.hold = 10 + rng() * 10;
  state.timeout = state.hold + 20;
  state.dartAt = DART_EVERY_MIN + rng() * (DART_EVERY_MAX - DART_EVERY_MIN);
  state.dartSide = 0;
}

export function stepBeg(
  state: BehaviorState,
  ctx: BehaviorContext,
  drive: Drive,
  dtSec: number,
): void {
  const { body, tuning, perception: p, mind, memory, rng, timeSec } = ctx;
  const bl = tuning.bodyLength;
  const stageSec = state.elapsed - state.stageStart;
  begSpot(ctx, spot);
  drive.options.reach = state.target;
  drive.options.openTop = state.target.y > comfortLimit(ctx.bounds, 'y', tuning);
  drive.skinTop = 0.3;

  if (p.food >= 0) {
    // Food at last: off to eat it, no sulking.
    state.done = true;
    return;
  }
  const lost = p.sense === 'none' && p.unsensedSec > BEG_LOST_SEC;
  if (lost || mind.fear > 0.35 || state.elapsed >= state.timeout) state.done = true;

  if (state.stage === 0) {
    state.target.x = spot.x;
    state.target.y = spot.y;
    state.target.z = spot.z;
    const distance = headFor(drive.heading, state.target, body, bl);
    drive.heading.pitch = clamp(drive.heading.pitch, -ATTEND_PITCH * 2, ATTEND_PITCH * 2);
    drive.wantSpeed = Math.max(arriveSpeed(distance, state.speed, tuning), CRAWL_SPEED);
    drive.moving = true;
    drive.excite = 0.4;
    if (distance < 0.5 || stageSec >= 8) nextStage(state);
  } else {
    // Following the owner along the glass, bobbing, now and then a dart to one side.
    const follow = smoothingFactor(BEG_FOLLOW_RATE, dtSec);
    state.target.x += (spot.x - state.target.x) * follow;
    state.target.y += (spot.y - state.target.y) * follow;
    if (state.dartSide !== 0 && state.elapsed >= state.dartAt + DART_SEC) {
      state.dartSide = 0;
      state.dartAt = state.elapsed + DART_EVERY_MIN + rng() * (DART_EVERY_MAX - DART_EVERY_MIN);
    } else if (state.dartSide === 0 && state.elapsed >= state.dartAt) {
      if (rng() < 0.5) state.dartSide = (rng() < 0.5 ? -1 : 1) * DART_REACH;
      else state.dartAt = state.elapsed + 1.5;
    }
    const bob = Math.sin(TAU * BOB_HZ * (timeSec - state.stageStart)) * BOB_REACH;
    drive.anchor.x = state.target.x + state.dartSide * bl;
    drive.anchor.y = state.target.y + bob * bl;
    drive.anchor.z = state.target.z;
    drive.anchorPull = BEG_PULL;
    const source = p.sense === 'seen' ? p.pointer : p.lastKnown;
    drive.heading.yaw = yawToward(source, body, body.yaw);
    drive.heading.pitch = 0;
    drive.turnFirst = false;
    drive.excite = 1;
    if (stageSec >= state.hold) state.done = true;
  }
  if (state.done) memory.begCooldownSec = BEG_COOLDOWN_SEC;
}

// --- The bubble nest --------------------------------------------------------------------------

/** No scare for this long (s) before the fish feels safe enough to build. */
const RELAXED_AFTER_SEC = 3600;
/** It builds only if it has eaten within this long (s). */
const FED_WITHIN_SEC = 24 * 3600;
/** Hours between visits to an existing nest (wary fish to tame), and before starting a new one. */
const TEND_EVERY_H = [5, 2.5] as const;
const START_EVERY_H = [8, 3] as const;
/** A spit of bubbles every few seconds, each adding this much to the raft. */
const SPIT_GROWTH = 0.01;
const SPIT_EVERY_MIN = 3;
const SPIT_EVERY_MAX = 5;
/** Body centre this far (BL) below the surface while building, nose up a little. */
const BUILD_BELOW = 0.3;
const BUILD_PITCH = 0.25;
const CLIMB_PITCH = 0.85;
const BUILD_TRAVEL_SEC = 30;

/**
 * How overdue a spell of nest building is, 0-1: only for a fish at ease (no scare for an hour,
 * fed within a day, no shyer than a stranger, the light on), and more often the tamer it is.
 */
export function nestUrge(ctx: BehaviorContext): number {
  const { memory: m, nest, clockSec, light, circadian } = ctx;
  const relaxed = smoothstep(
    0.75 * RELAXED_AFTER_SEC,
    RELAXED_AFTER_SEC,
    clockSec - m.lastScareClock,
  );
  const fed = clockSec - m.lastAteClock <= FED_WITHIN_SEC ? 1 : 0;
  const day = smoothstep(0.6, 0.9, light) * (1 - circadian.sleepiness);
  const safe = smoothstep(-0.1, 0.2, m.trust);
  const tame = tameness(m);
  const [slow, quick] = hasNest(nest) ? TEND_EVERY_H : START_EVERY_H;
  const interval = lerp(slow, quick, tame) * 3600;
  const due = smoothstep(0.8 * interval, 1.2 * interval, clockSec - nest.tendedClock);
  return relaxed * fed * day * safe * due;
}

const mouth = vec3();

export function startNest(state: BehaviorState, ctx: BehaviorContext): void {
  const { rng, nest } = ctx;
  setVec3(state.target, nest.station.x, nest.station.y, nest.station.z);
  state.speed = 0.7;
  // Two to five minutes at the surface.
  state.hold = 120 + rng() * 180;
  state.timeout = BUILD_TRAVEL_SEC + state.hold + 30;
  state.dartAt = 0;
}

export function stepNest(state: BehaviorState, ctx: BehaviorContext, drive: Drive): void {
  const { body, tuning, nest, mind, events, rng, clockSec } = ctx;
  const bl = tuning.bodyLength;
  const stageSec = state.elapsed - state.stageStart;
  drive.options.openTop = true;
  drive.options.reach = state.target;
  drive.skinTop = BUILD_BELOW - 0.05;
  drive.pitchLimit = CLIMB_PITCH;

  if (state.stage === 0) {
    const distance = headFor(drive.heading, state.target, body, bl);
    if (distance < 2.5) drive.options.ignore = OBSTACLE_HAMMOCK;
    drive.wantSpeed = Math.max(arriveSpeed(distance, state.speed, tuning), CRAWL_SPEED);
    drive.moving = true;
    if (distance < 0.35 || stageSec >= BUILD_TRAVEL_SEC) {
      nextStage(state);
      state.dartAt = state.elapsed + 1;
    }
  } else {
    drive.options.ignore = OBSTACLE_HAMMOCK;
    drive.anchor.x = state.target.x;
    drive.anchor.y = state.target.y;
    drive.anchor.z = state.target.z;
    drive.anchorPull = 1.2;
    drive.heading.yaw = yawToward(nest.centre, body, body.yaw);
    drive.heading.pitch = BUILD_PITCH;
    drive.turnFirst = false;
    if (state.elapsed >= state.dartAt) {
      // A gulp at the surface, then a spit of sticky bubbles into the raft.
      state.dartAt = state.elapsed + SPIT_EVERY_MIN + rng() * (SPIT_EVERY_MAX - SPIT_EVERY_MIN);
      forwardOf(body.yaw, 0, mouth);
      events.emit(
        'bubble',
        body.position.x + mouth.x * MOUTH_AHEAD * bl,
        ctx.decor.surfaceY - 0.04 * bl,
        body.position.z + mouth.z * MOUTH_AHEAD * bl,
      );
      gulpAir(mind, rng());
      growNest(nest, SPIT_GROWTH);
    }
    if (stageSec >= state.hold) state.done = true;
  }
  if (mind.fear > 0.25 || state.elapsed >= state.timeout) state.done = true;
  // A spell of work done; the next falls due hours from now. A spell cut short is resumed.
  if (state.done) nest.tendedClock = clockSec;
}
