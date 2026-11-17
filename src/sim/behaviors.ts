import {
  ATTEND_PITCH,
  type BehaviorContext,
  type BehaviorName,
  type BehaviorOutput,
  type BehaviorState,
  createDrive,
  desired,
  headFor,
  limitClimb,
  nextStage,
  resetDrive,
  type ScoredBehavior,
  yawToward,
} from './behavior-kit';
import { gapToGroup, nearObstacle, OBSTACLE_PLANT } from './decor';
import {
  loungeUrge,
  startEat,
  startForage,
  startHide,
  startRest,
  startSleep,
  startSurface,
  stepEat,
  stepForage,
  stepHide,
  stepRest,
  stepSleep,
  stepSurface,
} from './habits';
import { forwardOf, speedOf } from './locomotion';
import { clamp, lerp, smoothstep, wrapAngle } from './math';
import { byTrust, cellAt, type Memory, mealDue, noveltyOf, shyness, tameness } from './memory';
import { isStuffed } from './mind';
import { forgetLastKnown, noticeGlance } from './perception';
import { begUrge, nestUrge, startBeg, startNest, stepBeg, stepNest } from './social';
import {
  arriveSpeed,
  CRAWL_SPEED,
  clampToComfort,
  comfortLimit,
  keepClear,
  roomAlong,
  safeReverse,
} from './steering';
import type { MindTuning } from './tuning';
import { AXES, copyVec3, distanceVec3, setVec3, type Vec3, vec3 } from './vec3';

export {
  type BehaviorContext,
  type BehaviorName,
  type BehaviorOutput,
  type BehaviorState,
  createBehavior,
  createBehaviorOutput,
  type ScoredBehavior,
} from './behavior-kit';

export const SCORED_BEHAVIORS: readonly ScoredBehavior[] = [
  'explore',
  'hover',
  'look',
  'dash',
  'rest',
  'watch',
  'investigate',
  'wary',
  'surface',
  'eat',
  'forage',
  'sleep',
  'hide',
  'beg',
  'nest',
];

/** Seconds a behavior runs before score changes alone may replace it. */
const MIN_SEC: Readonly<Record<BehaviorName, number>> = {
  explore: 3,
  hover: 2,
  look: 1.5,
  dash: 2,
  rest: 8,
  watch: 2,
  investigate: 3,
  wary: 2,
  // A gulp of air is seen through; it is over in seconds.
  surface: 30,
  eat: 2,
  forage: 3,
  sleep: 20,
  hide: 5,
  beg: 3,
  nest: 10,
  startle: 0,
};

export function minSecFor(name: BehaviorName): number {
  return MIN_SEC[name];
}

// --- Scoring --------------------------------------------------------------------------------

/**
 * Eating outscores every idle behavior (explore at its brisk-morning best included, after
 * inertia), so food in sight or pellets landing break off whatever the fish was idly doing.
 */
const EAT = 0.95;
/** Pellets just landed: watching the owner or begging counts for this much. */
const SPLASH_DISTRACTS = 0.5;

/**
 * Scores in [0, 1]. Each is a weight times a few considerations (response curves over needs,
 * moods and senses). The calm weights keep the Phase 1 mix of exploring, hovering, looking and
 * the odd dash.
 */
export function scoreBehavior(name: ScoredBehavior, ctx: BehaviorContext): number {
  const { mind, perception: p, temperament: t, circadian: c } = ctx;
  const calm = 1 - mind.fear;
  const rested = smoothstep(0.15, 0.4, mind.energy);
  // Lying still ends when the breath runs out: the fish has to go up for air.
  const breath = 1 - smoothstep(0.8, 0.95, mind.air);
  const tapped = smoothstep(1.5, 3, mind.tapPressure);
  const m = ctx.memory;
  const fed = p.splashSec > 0 ? SPLASH_DISTRACTS : 1;
  switch (name) {
    case 'explore':
      return clamp(0.4 * rested * calm * (0.7 + 0.6 * t.activity) * c.activity, 0, 1);
    case 'hover':
      return 0.32 * (1 - 0.5 * mind.fear);
    case 'look':
      // Something just splashed in, or the glass was tapped: worth turning to see.
      return (p.glanceSec > 0 ? 0.2 + 0.4 * p.glanceStrength : 0.2 + 0.1 * mind.curiosity) * calm;
    case 'dash':
      return clamp(
        0.18 * smoothstep(0.5, 0.8, mind.energy) * calm * (2 * t.activity) * c.activity,
        0,
        1,
      );
    case 'rest':
      return clamp(Math.max(0.9 * (1 - rested), 0.65 * loungeUrge(ctx)), 0, 1) * breath;
    case 'watch': {
      // Felt only: it slipped behind; keep watching (and turn to see it) for a little less.
      if (p.sense === 'none') return 0;
      const watch =
        (p.sense === 'seen' ? 0.85 : 0.7) * smoothstep(0.25, 0.6, mind.curiosity) * calm * calm;
      // A tame fish swims over to greet an owner who has been away.
      const greet = p.sense === 'seen' && m.greetSec > 0 ? 0.9 * tameness(m) * calm : 0;
      // A hungry tame fish would rather beg than just look, and any fish would rather go to
      // pellets that just landed.
      return Math.max(watch, greet) * (1 - 0.6 * begUrge(ctx)) * fed;
    }
    case 'investigate':
      return p.sense === 'none' && p.lastKnownConfidence > 0
        ? 0.8 *
            smoothstep(0.1, 0.5, mind.curiosity) *
            smoothstep(0.05, 0.3, p.lastKnownConfidence) *
            calm *
            calm
        : 0;
    case 'wary':
      // A run of taps on the glass sends the fish into hiding rather than standing guard.
      return 0.95 * smoothstep(0.15, 0.55, mind.fear) * (1 - 0.6 * tapped);
    case 'surface':
      return 0.98 * smoothstep(0.55, 0.95, mind.air);
    case 'eat':
      // Food in sight is taken unless the fish is stuffed, hungry or not; pellets that just
      // landed are worth going to see either way (a stuffed fish only looks).
      if (p.food >= 0 && !isStuffed(mind)) return EAT * calm;
      return p.splashSec > 0 ? EAT * p.splashPull * calm : 0;
    case 'forage': {
      if (p.food >= 0 || p.splashSec > 0) return 0;
      const hungry = 0.3 * smoothstep(0.5, 0.95, mind.hunger) * c.activity;
      // Around the usual mealtime the fish waits up by the surface, hungry or not.
      const waiting = 0.7 * mealDue(m, ctx.clockSec);
      // Just fed: there may be more where that came from, full or not.
      const lingering = 0.75 * mind.foodSearch;
      return clamp(Math.max(hungry, waiting, lingering) * calm * (1 - mind.sleepiness), 0, 1);
    }
    case 'sleep':
      return 0.95 * smoothstep(0.55, 0.85, mind.sleepiness) * breath;
    case 'hide':
      return 0.97 * smoothstep(0.2, 0.5, mind.fear) * tapped;
    case 'beg':
      return 0.93 * begUrge(ctx) * calm * calm * fed;
    case 'nest':
      return 0.62 * nestUrge(ctx) * calm * breath;
  }
}

/** Watch distance of a fully shy and a fully tame fish, as multiples of a stranger's. */
const TRUST_SHY_DISTANCE = 1.87;
const TRUST_TAME_DISTANCE = 0.47;
/** BL nearer (bold) or farther (timid) at the ends of the seeded range. */
const BOLD_DISTANCE = 0.6;

/**
 * Preferred distance (BL) from the pointer while watching it: the debug slider's value for a
 * stranger, close to the glass for a tame fish, well back for a shy one; bold fish a bit nearer.
 */
export function watchDistanceFor(
  m: Readonly<Memory>,
  boldness: number,
  mt: Readonly<MindTuning>,
): number {
  const base = mt.watchDistance;
  const byOwner = byTrust(m, base * TRUST_SHY_DISTANCE, base, base * TRUST_TAME_DISTANCE);
  return byOwner + (0.5 - boldness) * BOLD_DISTANCE;
}

// --- Starting a behavior --------------------------------------------------------------------

/** Explore never asks for a climb steeper than this slope; pitch is limited anyway. */
const MAX_TARGET_SLOPE = 0.4;
/** Minimum straight run (BL) a dash needs; otherwise the fish explores instead. */
const DASH_MIN_RUN = 2.5;

/** Novelty above which a corner counts as new, and the fish looks round on arrival. */
const NOVEL_ABOVE = 0.75;
/** How much the explore target leans toward new corners, good places, the glass and cover. */
const NOVELTY_PULL = 0.6;
const PLACE_PULL = 0.6;
const TAME_FRONT = 0.5;
const SHY_COVER = 0.8;
const EXPLORE_CANDIDATES = 4;
const EXPLORE_TRIES = 8;
const candidate = vec3();

/**
 * How appealing an explore target is: a random draw, plus what the fish has learned. Curious
 * fish go for corners they have not seen lately; any fish for places where good things happened;
 * tame fish come to the front glass and shy ones keep near the plant.
 */
function exploreAppeal(ctx: BehaviorContext, point: Readonly<Vec3>): number {
  const { memory: m, bounds, temperament: t, decor, tuning, rng } = ctx;
  const cell = cellAt(point.x, point.y, bounds);
  const novelty = noveltyOf(m, cell);
  const good = Math.min((m.place[cell] ?? 0) / 2, 1);
  const front = (point.z / bounds.halfDepth + 1) / 2;
  // The plant and the driftwood it grows on are one shelter.
  const cover = decor.obstacles[OBSTACLE_PLANT]
    ? 1 - smoothstep(0.3, 3.3, gapToGroup(decor, OBSTACLE_PLANT, point) / tuning.bodyLength)
    : 0;
  return (
    rng() +
    NOVELTY_PULL * 2 * t.curiosity * novelty +
    PLACE_PULL * good +
    TAME_FRONT * tameness(m) * front +
    SHY_COVER * shyness(m) * cover
  );
}

function pickExploreTarget(ctx: BehaviorContext, state: BehaviorState): void {
  const { rng, bounds, tuning, mind, decor, memory } = ctx;
  const out = state.target;
  const from = ctx.body.position;
  const bl = tuning.bodyLength;
  state.curious = false;
  // In the drowsy hour before lights-off, the fish keeps near where it will sleep.
  const bed = mind.sleepSpot >= 0 ? decor.perches[mind.sleepSpot] : undefined;
  if (bed !== undefined && rng() < mind.sleepiness * 1.5) {
    for (let attempt = 0; attempt < 6; attempt++) {
      for (const axis of AXES) out[axis] = bed.position[axis] + (rng() * 2 - 1) * 1.5 * bl;
      clampToComfort(out, bounds, tuning);
      if (!nearObstacle(decor, out, 0.6 * bl)) break;
    }
  } else {
    // A few places worth swimming to; the most appealing wins (the last try if none is fit).
    let best = Number.NEGATIVE_INFINITY;
    let found = 0;
    for (let attempt = 0; attempt < EXPLORE_TRIES && found < EXPLORE_CANDIDATES; attempt++) {
      for (const axis of AXES) {
        candidate[axis] = (rng() * 2 - 1) * comfortLimit(bounds, axis, tuning);
      }
      const fit =
        distanceVec3(candidate, from) >= 2.5 * bl && !nearObstacle(decor, candidate, 0.6 * bl);
      if (!fit && (found > 0 || attempt < EXPLORE_TRIES - 1)) continue;
      found++;
      const appeal = exploreAppeal(ctx, candidate);
      if (appeal > best) {
        best = appeal;
        copyVec3(out, candidate);
        const cell = cellAt(candidate.x, candidate.y, bounds);
        state.curious = noveltyOf(memory, cell) > NOVEL_ABOVE;
      }
    }
  }
  const horizontal = Math.hypot(out.x - from.x, out.z - from.z);
  const climb = horizontal * MAX_TARGET_SLOPE;
  out.y = clamp(out.y, from.y - climb, from.y + climb);
}

const scratch = vec3();

/** Picks a straight run along the tank's long axis; returns false when there is no room. */
function pickDashTarget(ctx: BehaviorContext, out: Vec3): boolean {
  const { rng, tuning, bounds, body } = ctx;
  const bl = tuning.bodyLength;
  const run = (3.5 + rng() * 1.5) * bl;
  const limitX = comfortLimit(bounds, 'x', tuning);
  const limitY = comfortLimit(bounds, 'y', tuning);
  const limitZ = comfortLimit(bounds, 'z', tuning);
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
    clamp(body.position.y + scratch.y, -limitY, limitY),
    clamp(body.position.z + scratch.z, -limitZ, limitZ),
  );
  return true;
}

/** Escape headings tried either side of straight away from the threat (rad). */
const ESCAPE_STEP = Math.PI / 6;
const ESCAPE_STEPS = 6;
/** Open water (BL, to the glass) a burst and its glide need. */
const ESCAPE_ROOM = 4;

/**
 * Straight away from the threat often means straight into the back glass: the pointer is always
 * on the front. Takes the heading closest to "away" that has room for the burst, or failing
 * that, the one with the most room.
 */
function escapeYaw(away: number, ctx: BehaviorContext): number {
  const { body, bounds, tuning } = ctx;
  const bl = tuning.bodyLength;
  let roomiest = away;
  let mostRoom = Number.NEGATIVE_INFINITY;
  for (let i = 0; i <= ESCAPE_STEPS * 2; i++) {
    // 0, +1, -1, +2, -2, ... steps away from straight back.
    const k = i % 2 === 0 ? -i / 2 : (i + 1) / 2;
    const yaw = away + k * ESCAPE_STEP;
    const room = roomAlong(body.position, Math.cos(yaw), -Math.sin(yaw), bounds) / bl;
    if (room >= ESCAPE_ROOM) return wrapAngle(yaw);
    if (room > mostRoom) {
      mostRoom = room;
      roomiest = yaw;
    }
  }
  return wrapAngle(roomiest);
}

export function startBehavior(
  state: BehaviorState,
  name: BehaviorName,
  ctx: BehaviorContext,
): void {
  const { rng, tuning, body, perception: p, mindTuning: mt } = ctx;
  let kind = name;
  if (kind === 'dash' && !pickDashTarget(ctx, state.target)) kind = 'explore';

  state.name = kind;
  state.elapsed = 0;
  state.stage = 0;
  state.stageStart = 0;
  state.launched = false;
  state.done = false;
  state.vigor = 0.5 + rng() * 0.5;
  state.yaw = body.yaw;
  state.pitch = 0;
  state.speed = 0;
  state.spot = -1;
  state.hold = 0;
  state.peck = false;
  state.curious = false;
  state.nextAt = 0;
  state.side = 1;
  switch (kind) {
    case 'explore':
      pickExploreTarget(ctx, state);
      state.speed = tuning.cruiseSpeedMin + rng() * (tuning.cruiseSpeedMax - tuning.cruiseSpeedMin);
      state.timeout = 30;
      break;
    case 'hover':
      copyVec3(state.target, body.position);
      state.timeout = 3 + rng() * 6;
      break;
    case 'look': {
      const side = rng() < 0.5 ? -1 : 1;
      state.yaw =
        p.glanceSec > 0
          ? yawToward(p.glance, body, body.yaw)
          : wrapAngle(body.yaw + side * (0.8 + rng() * 1.6));
      state.pitch = (rng() - 0.5) * 0.3;
      forwardOf(state.yaw, state.pitch, scratch);
      const reach = 2 * tuning.bodyLength;
      setVec3(
        state.target,
        body.position.x + scratch.x * reach,
        body.position.y + scratch.y * reach,
        body.position.z + scratch.z * reach,
      );
      state.timeout = 6;
      break;
    }
    case 'dash':
      state.vigor = 1;
      state.timeout = 8;
      break;
    case 'rest':
      startRest(state, ctx);
      break;
    case 'surface':
      startSurface(state, ctx);
      break;
    case 'eat':
      startEat(state, ctx);
      break;
    case 'forage':
      startForage(state, ctx);
      break;
    case 'sleep':
      startSleep(state, ctx);
      break;
    case 'hide':
      startHide(state, ctx);
      break;
    case 'beg':
      startBeg(state, ctx);
      break;
    case 'nest':
      startNest(state, ctx);
      break;
    case 'watch':
      copyVec3(state.target, p.pointer);
      state.standoff = watchDistanceFor(ctx.memory, ctx.temperament.boldness, mt);
      state.vigor = 0.8 + rng() * 0.2;
      state.timeout = 60;
      break;
    case 'investigate':
      copyVec3(state.target, p.lastKnown);
      state.speed = 0.6 + rng() * 0.2;
      state.timeout = 25;
      break;
    case 'wary':
      copyVec3(state.target, p.lastKnownConfidence > 0 ? p.lastKnown : p.source);
      state.vigor = 1;
      state.timeout = 25;
      break;
    case 'startle':
      copyVec3(state.target, p.source);
      // A C-start flips the body round before the burst carries it off.
      state.yaw = escapeYaw(
        wrapAngle(yawToward(p.source, body, body.yaw + Math.PI) + Math.PI),
        ctx,
      );
      // Woken from sleep, the fish only jumps a little.
      state.vigor = ctx.mind.awokenSec < 0.5 ? DROWSY_STARTLE_VIGOR : STARTLE_VIGOR;
      state.hold = ctx.mind.awokenSec < 0.5 ? 1 + Math.floor(rng() * 2) : STARTLE_BEATS;
      state.timeout = 6;
      break;
  }
}

/** Turns a startle that has just begun into a flinch: the small jump of a fish woken at night. */
export function shrinkStartle(state: BehaviorState, ctx: BehaviorContext): void {
  state.vigor = DROWSY_STARTLE_VIGOR;
  state.hold = 1 + Math.floor(ctx.rng() * 2);
}

// --- Running a behavior ---------------------------------------------------------------------

// Noise lanes: unrelated rows of the same 2D noise field.
const LANE_WANDER_YAW = 11.3;
const LANE_WANDER_PITCH = 27.9;
const LANE_HOVER_YAW = 43.1;
const LANE_SEARCH_YAW = 59.7;
const HOVER_DRIFT_RATE = 0.08;
const HOVER_DRIFT_YAW = 0.25;
const LANE_HOVER_X = 71.9;
const LANE_HOVER_Y = 83.3;
const LANE_HOVER_Z = 97.1;
const LANE_HOVER_NOD = 113.7;
/** Hovering, the body wanders this far (BL) sideways and up or down from where it stopped... */
const HOVER_SWAY = 0.12;
const HOVER_SINK = 0.18;
/** ...the nose rocks this far (rad), all at this pace (noise features per second)... */
const HOVER_NOD = 0.1;
const HOVER_SWAY_RATE = 0.16;
/** ...easing in over this long, once the fish is slower than this (BL/s). */
const HOVER_SWAY_EASE_SEC = 2;
const HOVER_STILL_SPEED = 0.15;
/** How firmly it holds its wandering place (per second), and the room (BL) it keeps from decor. */
const HOVER_PULL = 0.6;
const HOVER_CLEAR = 0.5;
/** A dash starts once the fish points this close (rad) to where it is going. */
const DASH_AIM = 0.3;
/** Burst length of a startle, in tail beats. */
const STARTLE_BEATS = 3;
/** The flip ends this close (rad) to the escape heading, or after this long. */
const STARTLE_AIM = 0.6;
const STARTLE_FLIP_SEC = 0.6;
/** Turn vigor of a startle (scales the gait's turn rate and angular acceleration). */
const STARTLE_VIGOR = 4;
const DROWSY_STARTLE_VIGOR = 2.5;
/** Turning back to look at the threat is brisk, but no longer a reflex. */
const STARTLE_LOOK_VIGOR = 1.5;
/** A startled fish has faced its threat again once within this (rad). */
const FACED = 0.15;
/** Investigating: how close (BL) to swim to the last known position, and how long to search. */
const INVESTIGATE_REACH = 1.2;
/** Give up on reaching the spot after this long and search from wherever the fish got to. */
const INVESTIGATE_TRAVEL_SEC = 10;
const SEARCH_SEC = 4;
const SEARCH_SWEEP = 0.7;
/** Wary: distance (BL) the fish backs off to from a threat. */
const WARY_DISTANCE = 3.5;
/** Watch: pointer speeds (BL/s) that count as gentle and as rough, and how the standoff adapts. */
export const GENTLE_SPEED = 2;
const ROUGH_SPEED = 6;
/** A shy fish backs off from slower motion, a tame one only from faster. */
const SHY_ROUGH_SPEED = 3;
const TAME_ROUGH_SPEED = 8;
/** A tame fish may come this close (BL, body centre) to the front glass while watching. */
const TAME_GLASS_GAP = 0.55;
/** How interesting a corner it has not seen lately is (look score, like a glance). */
const CORNER_GLANCE = 0.7;
const STANDOFF_CLOSE_RATE = 0.08;
const STANDOFF_BACK_RATE = 1.5;
/** Watch keeps the standoff within this band (BL) either side of where it can settle. */
const STANDOFF_SLACK = 0.35;

const drive = createDrive();
const heading = drive.heading;

/** Runs the behavior one tick and fills `out` for the gait and locomotion layers. */
export function stepBehavior(
  state: BehaviorState,
  ctx: BehaviorContext,
  dtSec: number,
  out: BehaviorOutput,
): void {
  state.elapsed += dtSec;
  const { tuning, noise, timeSec, body, gait, perception: p, mind, mindTuning: mt } = ctx;
  const bl = tuning.bodyLength;
  const coasting = gait.name === 'burst' || gait.name === 'glide';
  let wantSpeed = 0;
  let moving = false;
  let reverse = 0;
  let turnFirst = true;
  out.request.burst = false;
  out.request.burstBeats = 0;
  resetDrive(drive, ctx);

  switch (state.name) {
    case 'explore': {
      const distance = headFor(heading, state.target, body, bl);
      // Wander: a slowly drifting offset from the straight line (the classic point on a circle
      // ahead of the fish), faded out near the target so arrive can land.
      const fade = clamp(distance / tuning.slowRadius, 0, 1);
      const t = timeSec * tuning.wanderRate;
      heading.yaw += noise(t, LANE_WANDER_YAW) * tuning.wanderYaw * fade;
      heading.pitch += noise(t, LANE_WANDER_PITCH) * tuning.wanderPitch * fade;
      wantSpeed = arriveSpeed(distance, state.speed, tuning);
      moving = true;
      if (distance < tuning.arriveRadius && state.curious) {
        // A corner it has not seen for a while: worth a look round.
        const side = ctx.rng() < 0.5 ? -1 : 1;
        const yaw = body.yaw + side * (0.8 + ctx.rng() * 1.6);
        setVec3(
          scratch,
          body.position.x + Math.cos(yaw) * 2 * bl,
          body.position.y,
          body.position.z - Math.sin(yaw) * 2 * bl,
        );
        noticeGlance(p, scratch, CORNER_GLANCE);
      }
      if (distance < tuning.arriveRadius || state.elapsed >= state.timeout) state.done = true;
      break;
    }
    case 'hover': {
      heading.yaw = state.yaw + noise(timeSec * HOVER_DRIFT_RATE, LANE_HOVER_YAW) * HOVER_DRIFT_YAW;
      const t = timeSec * HOVER_SWAY_RATE;
      heading.pitch = state.pitch + noise(t, LANE_HOVER_NOD) * HOVER_NOD;
      if (speedOf(body) > HOVER_STILL_SPEED * bl) {
        // Still coasting in: the place it holds is wherever it comes to a stop.
        copyVec3(state.target, body.position);
        state.stageStart = state.elapsed;
      } else {
        // Long fins weigh on a betta: holding still, it sinks and drifts a little and paddles
        // back, never quite fixed in the water.
        const reach = smoothstep(0, HOVER_SWAY_EASE_SEC, state.elapsed - state.stageStart) * bl;
        setVec3(
          drive.anchor,
          state.target.x + noise(t, LANE_HOVER_X) * HOVER_SWAY * reach,
          state.target.y + noise(t, LANE_HOVER_Y) * HOVER_SINK * reach,
          state.target.z + noise(t, LANE_HOVER_Z) * HOVER_SWAY * reach,
        );
        if (!nearObstacle(ctx.decor, drive.anchor, HOVER_CLEAR * bl)) {
          drive.anchorPull = HOVER_PULL;
        }
      }
      if (state.elapsed >= state.timeout) state.done = true;
      break;
    }
    case 'look': {
      heading.yaw = state.yaw;
      heading.pitch = state.pitch;
      const settled = Math.abs(wrapAngle(state.yaw - body.yaw)) < 0.08 && state.elapsed > 1.5;
      if (settled || state.elapsed >= state.timeout) state.done = true;
      break;
    }
    case 'dash': {
      headFor(heading, state.target, body, bl);
      if (state.launched && !coasting) state.done = true;
      const aimed = Math.abs(wrapAngle(heading.yaw - body.yaw)) < DASH_AIM;
      if (!state.launched && aimed && (gait.name === 'hover' || gait.name === 'cruise')) {
        out.request.burst = true;
        state.launched = true;
      }
      // While lining up, crawl so the turn gets the cruise turn rate.
      wantSpeed = state.launched ? tuning.cruiseSpeedMin : CRAWL_SPEED;
      moving = true;
      if (state.elapsed >= state.timeout) state.done = true;
      break;
    }
    case 'rest':
    case 'surface':
    case 'eat':
    case 'forage':
    case 'sleep':
    case 'hide':
    case 'beg':
    case 'nest':
      stepHabit(state, ctx, dtSec);
      wantSpeed = drive.wantSpeed;
      moving = drive.moving;
      reverse = drive.reverse;
      turnFirst = drive.turnFirst;
      break;
    case 'watch': {
      copyVec3(state.target, p.sense === 'seen' ? p.pointer : p.lastKnown);
      // Gentle motion lets the fish edge closer; rough motion pushes it back (and scares it).
      // How close, and how rough is too rough, depends on how well it knows its owner.
      const m = ctx.memory;
      const tame = tameness(m);
      const comfortable = watchDistanceFor(m, ctx.temperament.boldness, mt);
      const near = comfortable * 0.67;
      const far = comfortable + 1 + 1.5 * mind.fear;
      const rough = byTrust(m, SHY_ROUGH_SPEED, ROUGH_SPEED, TAME_ROUGH_SPEED);
      const closeRate = STANDOFF_CLOSE_RATE * byTrust(m, 0, 1, 3);
      if (p.pointerSpeed > rough) state.standoff += STANDOFF_BACK_RATE * dtSec;
      else if (p.pointerSpeed < GENTLE_SPEED) state.standoff -= closeRate * dtSec;
      state.standoff = clamp(state.standoff, near, far);

      const distance = headFor(heading, state.target, body, bl);
      // Where to hover: on the line to the pointer at the standoff, kept off the glass.
      const along = Math.max(distance - state.standoff, 0) * bl;
      setVec3(
        scratch,
        body.position.x + desired.x * along,
        body.position.y + desired.y * along,
        body.position.z + desired.z * along,
      );
      const front = scratch.z;
      clampToComfort(scratch, ctx.bounds, tuning);
      // A tame fish comes right up to the glass to see its owner.
      const glass = lerp(scratch.z, ctx.bounds.halfDepth - TAME_GLASS_GAP * bl, tame);
      if (front > scratch.z) scratch.z = Math.min(front, Math.max(scratch.z, glass));
      if (tame > 0) drive.options.reach = scratch;
      limitClimb(scratch, body.position);
      const toSpot = distanceVec3(scratch, body.position) / bl;
      if (distance > state.standoff + STANDOFF_SLACK && toSpot > tuning.arriveRadius) {
        headFor(heading, scratch, body, bl);
        const greeting = m.greetSec > 0 ? 0.2 : 0;
        wantSpeed = arriveSpeed(toSpot, 0.7 + 0.25 * tame + greeting, tuning);
        moving = true;
      } else if (distance < state.standoff - STANDOFF_SLACK) {
        reverse = clamp(state.standoff - distance, 0.3, 1);
      }
      // A pointer high above or below is followed with the eyes, not by tilting the whole body.
      heading.pitch = clamp(heading.pitch, -ATTEND_PITCH, ATTEND_PITCH);
      turnFirst = false;
      if (state.elapsed >= state.timeout) state.done = true;
      break;
    }
    case 'investigate': {
      if (state.stage === 0) {
        const distance = headFor(heading, state.target, body, bl);
        const along = Math.max(distance - INVESTIGATE_REACH, 0) * bl;
        setVec3(
          scratch,
          body.position.x + desired.x * along,
          body.position.y + desired.y * along,
          body.position.z + desired.z * along,
        );
        clampToComfort(scratch, ctx.bounds, tuning);
        limitClimb(scratch, body.position);
        const toSpot = headFor(heading, scratch, body, bl);
        heading.pitch = clamp(heading.pitch, -ATTEND_PITCH, ATTEND_PITCH);
        wantSpeed = arriveSpeed(toSpot, state.speed, tuning);
        moving = true;
        if (toSpot < tuning.arriveRadius || state.elapsed >= INVESTIGATE_TRAVEL_SEC) {
          nextStage(state);
          state.yaw = yawToward(state.target, body, body.yaw);
        }
      } else {
        // Hang about where the pointer was, glancing either side of it.
        const sweep = noise(timeSec * 0.5, LANE_SEARCH_YAW) * SEARCH_SWEEP;
        heading.yaw = state.yaw + sweep;
        if (state.elapsed - state.stageStart >= SEARCH_SEC) {
          forgetLastKnown(p);
          state.done = true;
        }
      }
      if (state.elapsed >= state.timeout) state.done = true;
      break;
    }
    case 'wary': {
      if (p.lastKnownConfidence > 0) copyVec3(state.target, p.lastKnown);
      const distance = headFor(heading, state.target, body, bl);
      heading.pitch = clamp(heading.pitch, -ATTEND_PITCH, ATTEND_PITCH);
      if (distance < WARY_DISTANCE) reverse = clamp((WARY_DISTANCE - distance) / 2, 0.3, 1);
      turnFirst = false;
      if (mind.fear < 0.1 || state.elapsed >= state.timeout) state.done = true;
      break;
    }
    case 'startle': {
      if (state.stage === 0) {
        // Flip: the body snaps round on the spot before any thrust, or the burst would carry the
        // fish into whatever it was facing (usually the glass).
        heading.yaw = state.yaw;
        heading.pitch = 0;
        const error = Math.abs(wrapAngle(state.yaw - body.yaw));
        // Vigor stays high into the burst: it also sets angular braking, and a fish spinning
        // this fast would otherwise overshoot the escape heading.
        if (error < STARTLE_AIM || state.elapsed >= STARTLE_FLIP_SEC) nextStage(state);
      }
      if (state.stage === 1) {
        heading.yaw = state.yaw;
        heading.pitch = 0;
        if (!state.launched) {
          out.request.burst = true;
          out.request.burstBeats = state.hold;
          state.launched = true;
        } else if (!coasting) {
          nextStage(state);
          state.vigor = STARTLE_LOOK_VIGOR;
        }
        wantSpeed = tuning.cruiseSpeedMin;
        moving = true;
      } else if (state.stage === 2) {
        // Turn back to see what that was.
        if (p.sense !== 'none') copyVec3(state.target, p.source);
        heading.yaw = yawToward(state.target, body, body.yaw);
        const faced = Math.abs(wrapAngle(heading.yaw - body.yaw)) < FACED;
        if (faced || state.elapsed - state.stageStart >= 3) state.done = true;
      }
      if (state.elapsed >= state.timeout) state.done = true;
      break;
    }
  }

  // A coasting fish still needs to miss the walls (and the decor), whatever the behavior wants.
  wantSpeed = keepClear(
    heading,
    wantSpeed,
    moving || coasting,
    state.done,
    body,
    ctx.bounds,
    tuning,
    drive.options,
  );

  out.desiredYaw = heading.yaw;
  // Turn first, then climb or dive: fish rarely change depth in the middle of a big turn, and
  // doing both at once made every turn start with the same nose-up move.
  const turning = Math.abs(wrapAngle(heading.yaw - body.yaw));
  out.desiredPitch = turnFirst
    ? heading.pitch * (1 - smoothstep(0.3, 1.2, turning))
    : heading.pitch;
  out.vigor = state.vigor;
  out.reverse = safeReverse(reverse, body, ctx.bounds, tuning);
  out.request.speed = wantSpeed;
  out.request.calm = drive.slump;
  out.request.excite = drive.excite;
  out.pitchLimit = drive.pitchLimit;
  out.skinTop = drive.skinTop;
  out.skinBottom = drive.skinBottom;
  out.anchorPull = drive.anchorPull;
  copyVec3(out.anchor, drive.anchor);
  out.slump = drive.slump;
}

function stepHabit(state: BehaviorState, ctx: BehaviorContext, dtSec: number): void {
  switch (state.name) {
    case 'rest':
      stepRest(state, ctx, drive);
      break;
    case 'surface':
      stepSurface(state, ctx, drive);
      break;
    case 'eat':
      stepEat(state, ctx, drive);
      break;
    case 'forage':
      stepForage(state, ctx, drive);
      break;
    case 'sleep':
      stepSleep(state, ctx, drive);
      break;
    case 'hide':
      stepHide(state, ctx, drive);
      break;
    case 'beg':
      stepBeg(state, ctx, drive, dtSec);
      break;
    case 'nest':
      stepNest(state, ctx, drive);
      break;
    default:
      break;
  }
}
