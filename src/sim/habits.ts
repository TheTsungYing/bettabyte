import {
  type BehaviorContext,
  type BehaviorState,
  type Drive,
  headFor,
  nextStage,
  yawToward,
} from './behavior-kit';
import {
  type Decor,
  nearObstacle,
  OBSTACLE_HAMMOCK,
  OBSTACLE_PLANT,
  type PerchSpot,
} from './decor';
import { type Pellet, removePellet } from './food';
import { forwardOf } from './locomotion';
import { clamp, lerp, smoothstep, wrapAngle } from './math';
import { cellCentre, gainTrust, mealDue, PLACE_COLUMNS, PLACE_ROWS, TRUST } from './memory';
import { eatPellet, finishRest, gulpAir, isStuffed } from './mind';
import { forgetSplash, MOUTH_AHEAD } from './perception';
import type { Rng } from './rng';
import { arriveSpeed, CRAWL_SPEED, clampToComfort, comfortLimit } from './steering';
import { copyVec3, distanceVec3, setVec3, type Vec3, vec3 } from './vec3';

/*
 * The betta's own habits: rising for air, eating, foraging, lying on a leaf, sleeping, hiding in
 * the plant. Each has a start (pick where to go) and a step (go there and do it); the shared
 * code in behaviors.ts turns the drive into steering.
 */

// --- Perching (rest on a leaf, sleep) ---------------------------------------------------------

const PERCH_TRAVEL = 0;
const PERCH_ALIGN = 1;
const PERCH_SETTLE = 2;
/** Stage of a perch once the fish lies still on it. */
export const PERCH_SETTLED = 3;
/** The fish lines up this far (BL) in front of its perch (the camera side), a little above. */
const STAGING_FRONT = 0.9;
const STAGING_RISE = 0.15;
/** Give up on reaching the staging point after this long and settle from where the fish is. */
const PERCH_TRAVEL_SEC = 30;
const PERCH_ALIGN_SEC = 4;
const PERCH_SETTLE_SEC = 6;
/** How close (BL) to the staging point counts as there. */
const STAGING_REACH = 0.4;
/** Breath held this long makes a resting or sleeping fish get up for air. */
const AIR_GET_UP = 0.92;

const staging = vec3();

function perchAt(ctx: BehaviorContext, index: number): PerchSpot | undefined {
  return ctx.decor.perches[index];
}

/**
 * Swims to a perch, turns to lie along it, eases onto it and stays. Returns true once settled.
 * `slump` is how relaxed the fish lies (1 = asleep).
 */
function stepPerch(
  state: BehaviorState,
  ctx: BehaviorContext,
  drive: Drive,
  slump: number,
): boolean {
  const spot = perchAt(ctx, state.spot);
  if (!spot) {
    state.done = true;
    return false;
  }
  const { tuning, body } = ctx;
  const bl = tuning.bodyLength;
  const p = spot.position;
  setVec3(staging, p.x, p.y + STAGING_RISE * bl, p.z + STAGING_FRONT * bl);
  const nearTop = p.y > comfortLimit(ctx.bounds, 'y', tuning);
  drive.options.openTop = nearTop;
  drive.options.reach = staging;
  if (spot.kind === 'sand') {
    drive.options.openBottom = true;
    drive.skinBottom = Math.min(tuning.skin, ((p.y + ctx.bounds.halfHeight) / bl) * 0.9);
  }
  const stageSec = state.elapsed - state.stageStart;

  if (state.stage === PERCH_TRAVEL) {
    const distance = headFor(drive.heading, staging, body, bl);
    if (distance < 2.5) drive.options.ignore = spot.obstacle;
    drive.wantSpeed = arriveSpeed(distance, state.speed, tuning);
    drive.moving = true;
    if (distance < STAGING_REACH || stageSec >= PERCH_TRAVEL_SEC) nextStage(state);
    return false;
  }
  drive.options.ignore = spot.obstacle;
  drive.heading.yaw = spot.yaw;
  drive.heading.pitch = 0;
  drive.turnFirst = false;
  if (state.stage === PERCH_ALIGN) {
    // Hold by the staging point while turning to lie along the leaf.
    drive.anchor.x = staging.x;
    drive.anchor.y = staging.y;
    drive.anchor.z = staging.z;
    drive.anchorPull = 0.6;
    const aligned = Math.abs(wrapAngle(spot.yaw - body.yaw)) < 0.2;
    if (aligned || stageSec >= PERCH_ALIGN_SEC) nextStage(state);
    return false;
  }
  drive.anchor.x = p.x;
  drive.anchor.y = p.y;
  drive.anchor.z = p.z;
  if (state.stage === PERCH_SETTLE) {
    // Sculling sideways onto the leaf: slow at first, then settling in.
    drive.anchorPull = 0.5 + 0.3 * Math.min(stageSec, 3);
    drive.slump = slump * smoothstep(0, PERCH_SETTLE_SEC, stageSec);
    const there = distanceVec3(body.position, p) / bl < 0.08;
    if (there || stageSec >= PERCH_SETTLE_SEC) nextStage(state);
    return false;
  }
  drive.anchorPull = 1.5;
  drive.slump = slump;
  // A sleeping or resting fish drifts a hair about its heading; perfectly still reads as frozen.
  drive.heading.yaw = spot.yaw + ctx.noise(ctx.timeSec * 0.05, 71.3) * 0.08;
  return true;
}

/** Perches a rested fish lounges on: the hammock, or one of the plant's leaves. */
function pickLeaf(ctx: BehaviorContext): number {
  const { perches } = ctx.decor;
  const roll = ctx.rng();
  const hammock = perches.findIndex((s) => s.kind === 'hammock');
  if (roll < 0.4 && hammock >= 0) return hammock;
  let count = 0;
  for (const s of perches) if (s.kind === 'plant') count++;
  let pick = Math.floor(ctx.rng() * count);
  for (let i = 0; i < perches.length; i++) {
    if (perches[i]?.kind !== 'plant') continue;
    if (pick-- === 0) return i;
  }
  return hammock;
}

/** Tonight's bed, chosen once per night: among the plant's leaves 50%, the hammock 30%, the sand 20%. */
export function pickSleepSpot(rng: Rng, decor: Decor): number {
  const roll = rng();
  const { perches } = decor;
  if (roll < 0.5) {
    const leaves = perches.filter((s) => s.kind === 'plant');
    const leaf = leaves[Math.floor(rng() * leaves.length)];
    if (leaf) return perches.indexOf(leaf);
  }
  const kind = roll < 0.8 ? 'hammock' : 'sand';
  const index = perches.findIndex((s) => s.kind === kind);
  return index >= 0 ? index : 0;
}

/** How overdue a daytime lie-down is, 0-1; the afternoon lull brings it forward. */
export function loungeUrge(ctx: BehaviorContext): number {
  const { mind, circadian } = ctx;
  const due = mind.restDue * (1 - 0.35 * circadian.afternoon);
  return smoothstep(0.9 * due, 1.1 * due, mind.sinceRest) * (1 - mind.sleepiness);
}

const LOW_REST_FRACTION = 0.85;
/** Chance a merely tired fish goes to a leaf instead of sinking low on the spot. */
const TIRED_ON_LEAF = 0.25;

export function startRest(state: BehaviorState, ctx: BehaviorContext): void {
  const { rng, mind, tuning, body } = ctx;
  const tired = 1 - smoothstep(0.15, 0.4, mind.energy);
  // A lounging fish lies on a leaf; a tired one mostly just sinks low wherever it is.
  const onLeaf = loungeUrge(ctx) >= tired || rng() < TIRED_ON_LEAF;
  state.speed = 0.5;
  state.hold = 60 + rng() * 120;
  if (onLeaf) {
    state.spot = pickLeaf(ctx);
    state.timeout = PERCH_TRAVEL_SEC + PERCH_ALIGN_SEC + PERCH_SETTLE_SEC + state.hold + 30;
    return;
  }
  state.spot = -1;
  setVec3(
    state.target,
    body.position.x,
    -comfortLimit(ctx.bounds, 'y', tuning) * LOW_REST_FRACTION,
    body.position.z,
  );
  clampToComfort(state.target, ctx.bounds, tuning);
  state.speed = 0.4;
  state.timeout = 90;
}

export function stepRest(state: BehaviorState, ctx: BehaviorContext, drive: Drive): void {
  const { mind, tuning, body, noise, timeSec } = ctx;
  const bl = tuning.bodyLength;
  if (state.spot >= 0) {
    const settled = stepPerch(state, ctx, drive, 0.55);
    const lain = settled ? state.elapsed - state.stageStart : 0;
    if (lain >= state.hold && mind.energy >= 0.5) state.done = true;
  } else if (state.stage === 0) {
    const distance = headFor(drive.heading, state.target, body, bl);
    drive.wantSpeed = arriveSpeed(distance, state.speed, tuning);
    drive.moving = true;
    if (distance < tuning.arriveRadius * 1.5) {
      nextStage(state);
      state.yaw = body.yaw;
    }
  } else {
    drive.heading.yaw = state.yaw + noise(timeSec * 0.08, 43.1) * 0.25;
    drive.heading.pitch = 0;
    drive.slump = 0.3;
    if (mind.energy >= 0.9) state.done = true;
  }
  if (mind.air >= AIR_GET_UP || state.elapsed >= state.timeout) state.done = true;
  if (state.done) finishRest(mind, ctx.mindTuning, ctx.rng());
}

export function startSleep(state: BehaviorState, ctx: BehaviorContext): void {
  if (ctx.mind.sleepSpot < 0) ctx.mind.sleepSpot = pickSleepSpot(ctx.rng, ctx.decor);
  state.spot = ctx.mind.sleepSpot;
  state.speed = 0.45;
  // Sleep lasts until morning (or a need or a scare gets the fish up).
  state.timeout = Number.POSITIVE_INFINITY;
}

/** Below this sleepiness the fish is awake for good (morning, or woken up). */
const SLEEPINESS_AWAKE = 0.35;

export function stepSleep(state: BehaviorState, ctx: BehaviorContext, drive: Drive): void {
  stepPerch(state, ctx, drive, 1);
  if (ctx.mind.sleepiness < SLEEPINESS_AWAKE || ctx.mind.air >= AIR_GET_UP) state.done = true;
}

/** A settled sleeper: the senses are mostly off. */
export function isAsleep(state: Readonly<BehaviorState>): boolean {
  return state.name === 'sleep' && state.stage >= PERCH_SETTLED;
}

// --- Rising for air ---------------------------------------------------------------------------

/** Body centre this far (BL) below the surface when the mouth breaks it, nose up. */
const GULP_BELOW = 0.3;
/** Rising for air or a floating pellet, the nose may tilt this far (rad, about 50 degrees). */
const CLIMB_PITCH = 0.85;
const GULP_SEC = 0.5;
const DESCEND_SEC = 3;
const BUBBLE_CHANCE = 0.4;

const forwardH = { x: 0, z: 0 };

function horizontalForward(yaw: number): void {
  forwardH.x = Math.cos(yaw);
  forwardH.z = -Math.sin(yaw);
}

export function startSurface(state: BehaviorState, ctx: BehaviorContext): void {
  const { body, tuning, bounds, decor } = ctx;
  const bl = tuning.bodyLength;
  const top = decor.surfaceY - GULP_BELOW * bl;
  horizontalForward(body.yaw);
  // Far enough ahead that the climb is not steeper than the fish tilts.
  const run = clamp((top - body.position.y) / Math.tan(CLIMB_PITCH * 0.85), 1.2 * bl, 4 * bl);
  const limitX = comfortLimit(bounds, 'x', tuning);
  const limitZ = comfortLimit(bounds, 'z', tuning);
  let x = clamp(body.position.x + forwardH.x * run, -limitX, limitX);
  const z = clamp(body.position.z + forwardH.z * run, -limitZ, limitZ);
  setVec3(state.target, x, top, z);
  // Not under the hammock leaf.
  if (nearObstacle(decor, state.target, 0.8 * bl)) x -= Math.sign(x) * 2 * bl;
  state.target.x = clamp(x, -limitX, limitX);
  state.speed = 0.8;
  state.timeout = 20;
}

export function stepSurface(state: BehaviorState, ctx: BehaviorContext, drive: Drive): void {
  const { body, tuning, decor, mind, events, rng } = ctx;
  const bl = tuning.bodyLength;
  const stageSec = state.elapsed - state.stageStart;
  drive.options.openTop = true;
  drive.skinTop = GULP_BELOW - 0.05;
  drive.pitchLimit = CLIMB_PITCH;
  if (state.stage === 0) {
    const distance = headFor(drive.heading, state.target, body, bl);
    drive.wantSpeed = Math.max(arriveSpeed(distance, state.speed, tuning), CRAWL_SPEED);
    drive.moving = true;
    if (body.position.y >= decor.surfaceY - (GULP_BELOW + 0.12) * bl) {
      horizontalForward(body.yaw);
      events.emit(
        'gulp',
        body.position.x + forwardH.x * MOUTH_AHEAD * bl * 0.6,
        decor.surfaceY,
        body.position.z + forwardH.z * MOUTH_AHEAD * bl * 0.6,
      );
      gulpAir(mind, rng());
      nextStage(state);
    }
  } else if (state.stage === 1) {
    drive.heading.pitch = 0.35;
    drive.turnFirst = false;
    if (stageSec >= GULP_SEC) {
      nextStage(state);
      horizontalForward(body.yaw);
      setVec3(
        state.target,
        body.position.x + forwardH.x * 1.5 * bl,
        body.position.y - 1.3 * bl,
        body.position.z + forwardH.z * 1.5 * bl,
      );
      clampToComfort(state.target, ctx.bounds, tuning);
    }
  } else {
    const distance = headFor(drive.heading, state.target, body, bl);
    drive.heading.pitch = Math.max(drive.heading.pitch, -tuning.maxPitch);
    drive.wantSpeed = Math.max(arriveSpeed(distance, 0.6, tuning), CRAWL_SPEED);
    drive.moving = true;
    if (!state.launched && stageSec >= 0.8) {
      state.launched = true;
      // Now and then a little air escapes from the gills on the way down.
      if (rng() < BUBBLE_CHANCE) {
        events.emit('bubble', body.position.x, body.position.y + 0.1 * bl, body.position.z);
      }
    }
    if (stageSec >= DESCEND_SEC || distance < tuning.arriveRadius) state.done = true;
  }
  if (state.elapsed >= state.timeout) {
    // Could not get up there (boxed in); breathe anyway rather than try again at once.
    if (state.stage === 0) gulpAir(mind, rng());
    state.done = true;
  }
}

// --- Eating and foraging ----------------------------------------------------------------------

/** Within this distance (BL) of the mouth a pellet is snapped up. */
const BITE_REACH = 0.35;
const CHEW_SEC = 0.8;
/** The last stretch to a pellet is a quick dart. */
const DART_RANGE = 1.5;
const DART_SPEED = 0.9;
/** Stages of eat: going to the food, swallowing a pellet, looking at food it will not take. */
const EAT_GO = 0;
const EAT_CHEW = 1;
const EAT_LOOK = 2;
/** Going to see without eating, the fish stops this far (BL) off and looks this long (s). */
const LOOK_REACH = 1.2;
const LOOK_SEC = 2.5;

/**
 * A pellet this close (BL) but not in line with the mouth is not chased round in a loop: the
 * fish holds station, tips its head toward it and sculls up, down or back onto it with its
 * pectoral fins, as a betta picking food out of the water does. Once the mouth lines up (within
 * PICK_AIM, as a cosine) the last stretch is the usual dart.
 */
const PICK_RANGE = 1.5;
const PICK_AIM = Math.cos(0.45);
/**
 * Food more steeply above or below than this (rad) is out of reach of a swimming climb or dive
 * (the nose cannot point at it), at any distance: the fish goes straight up or down to it.
 * Turning toward a spot almost straight below or above only winds a swimming fish into a spiral.
 */
const PICK_STEEP = 0.7;
/** Farther off, food more than this far off the nose (as a cosine) is turned onto at a crawl. */
const TURN_AIM = Math.cos(0.9);
/**
 * Nose up or down this far (rad) at most while picking close by; a long way up or down (from
 * PICK_NEAR to PICK_FAR BL) the head tips as far as a climb does, so the drop reads as a dive.
 */
const PICK_PITCH = 0.6;
const PICK_NEAR = 1.5;
const PICK_FAR = 4;
/** Closing speed (BL/s): this close by, rising to the second a long way off; pull per second. */
const PICK_SPEED = 0.8;
const PICK_SPEED_FAR = 1.4;
const PICK_PULL = 2;
/** Closer than this (BL, level) the fish keeps its heading and backs or edges onto the pellet. */
const PICK_TURN = 0.6;
/** Room (BL) kept below the surface and above the sand while sculling. */
const PICK_TOP = 0.2;
const PICK_BOTTOM = 0.12;

const mouth = vec3();
const ahead = vec3();
const goal = vec3();

/** Holds station and sculls toward `target` so the mouth comes to it (see PICK_RANGE). */
function pickUp(ctx: BehaviorContext, drive: Drive, target: Readonly<Vec3>): void {
  const { body, tuning, decor } = ctx;
  const bl = tuning.bodyLength;
  const p = body.position;
  const level = Math.hypot(target.x - p.x, target.z - p.z);
  const yaw = level / bl > PICK_TURN ? yawToward(target, body, body.yaw) : body.yaw;
  drive.heading.yaw = yaw;
  const far = smoothstep(PICK_NEAR, PICK_FAR, distanceVec3(target, p) / bl);
  const tilt = lerp(PICK_PITCH, CLIMB_PITCH, far);
  drive.heading.pitch = clamp(Math.atan2(target.y - p.y, level), -tilt, tilt);
  drive.turnFirst = false;
  drive.moving = false;
  drive.wantSpeed = 0;
  // Where the body has to be for the mouth to reach the pellet, as the fish is facing now.
  setVec3(
    goal,
    target.x - ahead.x * MOUTH_AHEAD * bl,
    clamp(
      target.y - ahead.y * MOUTH_AHEAD * bl,
      decor.floorY + PICK_BOTTOM * bl,
      decor.surfaceY - PICK_TOP * bl,
    ),
    target.z - ahead.z * MOUTH_AHEAD * bl,
  );
  const gap = distanceVec3(goal, p);
  const speed = lerp(PICK_SPEED, PICK_SPEED_FAR, far);
  const step = Math.min(1, (speed * bl) / PICK_PULL / Math.max(gap, 1e-9));
  setVec3(
    drive.anchor,
    p.x + (goal.x - p.x) * step,
    p.y + (goal.y - p.y) * step,
    p.z + (goal.z - p.z) * step,
  );
  drive.anchorPull = PICK_PULL;
}

export function startEat(state: BehaviorState, ctx: BehaviorContext): void {
  const p = ctx.perception;
  state.spot = p.food;
  copyVec3(state.target, p.splash);
  state.speed = 0.75;
  state.timeout = 40;
}

/** The meal (or the look) is over: the pellets that landed are no longer news. */
function finishEat(state: BehaviorState, ctx: BehaviorContext): void {
  forgetSplash(ctx.perception);
  state.done = true;
}

function enterStage(state: BehaviorState, stage: number): void {
  state.stage = stage;
  state.stageStart = state.elapsed;
}

/**
 * Goes to the food and eats it pellet by pellet until stuffed. Pellets that just landed are
 * worth going to see either way: a stuffed fish swims over, looks and leaves them; a fish that
 * cannot see them yet heads for the splash until it does.
 */
export function stepEat(state: BehaviorState, ctx: BehaviorContext, drive: Drive): void {
  const { body, tuning, decor, food, mind, perception: p } = ctx;
  const bl = tuning.bodyLength;
  const stuffed = isStuffed(mind);
  if (state.stage === EAT_CHEW) {
    // A moment to swallow, then the next pellet unless stuffed.
    if (state.elapsed - state.stageStart >= CHEW_SEC) {
      if (stuffed || (p.food < 0 && p.splashSec <= 0)) finishEat(state, ctx);
      else {
        state.stage = EAT_GO;
        state.spot = p.food;
      }
    }
    return;
  }
  if (state.stage === EAT_LOOK) {
    // Hold still, facing the food it came to see.
    drive.heading.yaw = yawToward(state.target, body, body.yaw);
    drive.heading.pitch = 0;
    drive.turnFirst = false;
    const looked = state.elapsed - state.stageStart >= LOOK_SEC;
    if (looked || state.elapsed >= state.timeout) finishEat(state, ctx);
    return;
  }
  let pellet: Pellet | undefined = food.pellets[state.spot];
  if (!pellet || pellet.stage === 'free') {
    pellet = p.food >= 0 ? food.pellets[p.food] : undefined;
    state.spot = p.food;
  }
  if (pellet?.stage === 'free') pellet = undefined;
  if (!pellet && p.splashSec <= 0) {
    finishEat(state, ctx);
    return;
  }
  const target = pellet ? pellet.position : p.splash;
  copyVec3(state.target, target);
  const distance = headFor(drive.heading, target, body, bl);
  if (target.y > decor.surfaceY - 0.8 * bl) {
    drive.options.openTop = true;
    drive.skinTop = 0.2;
  }
  if (target.y < decor.floorY + 0.5 * bl) {
    drive.options.openBottom = true;
    drive.skinBottom = 0.12;
  }
  drive.pitchLimit = CLIMB_PITCH;
  if (distance < 2.5 && nearObstacle(decor, target, 0.5 * bl)) {
    drive.options.ignore = target.x > 0 ? OBSTACLE_HAMMOCK : OBSTACLE_PLANT;
  }
  drive.moving = true;
  drive.turnFirst = false;
  if (state.elapsed >= state.timeout) {
    finishEat(state, ctx);
    return;
  }
  if (stuffed || !pellet) {
    // Only going to see: too full to eat, or the pellets are not in sight yet.
    drive.wantSpeed = arriveSpeed(Math.max(distance - LOOK_REACH, 0), state.speed, tuning);
    if (distance < LOOK_REACH) enterStage(state, EAT_LOOK);
    return;
  }
  forwardOf(body.yaw, body.pitch, ahead);
  setVec3(
    mouth,
    body.position.x + ahead.x * MOUTH_AHEAD * bl,
    body.position.y + ahead.y * MOUTH_AHEAD * bl,
    body.position.z + ahead.z * MOUTH_AHEAD * bl,
  );
  const toFood = distanceVec3(mouth, target);
  const aim =
    toFood > 1e-9
      ? ((target.x - mouth.x) * ahead.x +
          (target.y - mouth.y) * ahead.y +
          (target.z - mouth.z) * ahead.z) /
        toFood
      : 1;
  const level = Math.hypot(target.x - body.position.x, target.z - body.position.z);
  const steep = Math.atan2(Math.abs(target.y - body.position.y), level) > PICK_STEEP;
  if ((distance < PICK_RANGE && aim < PICK_AIM) || steep) {
    pickUp(ctx, drive, target);
  } else {
    drive.wantSpeed =
      distance > DART_RANGE ? arriveSpeed(distance, state.speed, tuning) : DART_SPEED;
    // Food well off the nose: slow to a crawl and turn onto it tightly, instead of sweeping
    // round it in a wide loop at full speed.
    if (aim < TURN_AIM) drive.wantSpeed = Math.min(drive.wantSpeed, CRAWL_SPEED);
  }

  if (toFood / bl < BITE_REACH) {
    removePellet(food, pellet);
    eatPellet(mind, ctx.mindTuning, ctx.temperament);
    // Every pellet came from the owner: a little more trust, within the day's limit.
    gainTrust(ctx.memory, TRUST.feed, ctx.clockSec, ctx.temperament);
    ctx.memory.lastAteClock = ctx.clockSec;
    enterStage(state, EAT_CHEW);
  }
}

/** The top-row cell where food has landed most, or -1 when nowhere stands out. */
function usualFeedingCell(ctx: BehaviorContext): number {
  const { place } = ctx.memory;
  let best = -1;
  let most = 0.5;
  for (let col = 0; col < PLACE_COLUMNS; col++) {
    const cell = (PLACE_ROWS - 1) * PLACE_COLUMNS + col;
    if ((place[cell] ?? 0) > most) {
      most = place[cell] ?? 0;
      best = cell;
    }
  }
  return best;
}

export function startForage(state: BehaviorState, ctx: BehaviorContext): void {
  const { rng, body, bounds, tuning, decor } = ctx;
  const bl = tuning.bodyLength;
  const limitX = comfortLimit(bounds, 'x', tuning);
  const limitZ = comfortLimit(bounds, 'z', tuning);
  const waiting = mealDue(ctx.memory, ctx.clockSec) > 0;
  // Waiting for a meal: up by the surface where food usually lands, not picking at the sand.
  state.peck = !waiting && rng() < 0.3;
  const usual = waiting ? usualFeedingCell(ctx) : -1;
  // Just fed: it casts about near where it ate rather than patrolling the whole glass.
  const lingering = !waiting && ctx.mind.foodSearch > 0;
  if (lingering) state.peck = false;
  for (let attempt = 0; attempt < 4; attempt++) {
    if (lingering) {
      setVec3(
        state.target,
        body.position.x + (rng() * 2 - 1) * SEARCH_REACH * bl,
        body.position.y + (rng() * 2 - 1) * SEARCH_RISE * bl,
        body.position.z + (rng() * 2 - 1) * SEARCH_REACH * bl,
      );
      clampToComfort(state.target, bounds, tuning);
    } else if (usual >= 0) {
      setVec3(
        state.target,
        clamp(cellCentre(usual, bounds).x + (rng() * 2 - 1) * bl, -limitX, limitX),
        comfortLimit(bounds, 'y', tuning) * 0.95,
        limitZ * (0.5 + 0.5 * rng()),
      );
    } else if (state.peck) {
      // Pick at the sand a little way off, toward the front.
      setVec3(
        state.target,
        clamp(body.position.x + (rng() * 2 - 1) * 2 * bl, -limitX, limitX),
        decor.floorY + 0.1 * bl,
        clamp(rng() * limitZ, -limitZ, limitZ),
      );
    } else {
      // Patrol along the top of the front glass, where food usually comes from.
      setVec3(
        state.target,
        (rng() * 2 - 1) * limitX,
        comfortLimit(bounds, 'y', tuning) * 0.95,
        limitZ * (0.5 + 0.5 * rng()),
      );
    }
    if (!nearObstacle(decor, state.target, 0.8 * bl)) break;
  }
  state.speed = lingering ? 0.5 : 0.7;
  state.timeout = 20;
}

/** Looking for more after a meal: each cast goes this far (BL) across and up or down. */
const SEARCH_REACH = 1.8;
const SEARCH_RISE = 0.5;
const PECK_SEC = 1.5;

export function stepForage(state: BehaviorState, ctx: BehaviorContext, drive: Drive): void {
  const { body, tuning } = ctx;
  const bl = tuning.bodyLength;
  if (state.peck) {
    drive.options.openBottom = true;
    drive.skinBottom = 0.15;
    drive.pitchLimit = 0.7;
  }
  if (state.stage === 0) {
    const distance = headFor(drive.heading, state.target, body, bl);
    drive.wantSpeed = arriveSpeed(distance, state.speed, tuning);
    drive.moving = true;
    if (distance < tuning.arriveRadius) {
      if (state.peck) nextStage(state);
      else state.done = true;
    }
  } else {
    drive.heading.pitch = -0.5;
    drive.turnFirst = false;
    if (state.elapsed - state.stageStart >= PECK_SEC) state.done = true;
  }
  if (state.elapsed >= state.timeout) state.done = true;
}

// --- Hiding -----------------------------------------------------------------------------------

export function startHide(state: BehaviorState, ctx: BehaviorContext): void {
  const { decor, perception: p, tuning } = ctx;
  const bl = tuning.bodyLength;
  const plant = decor.obstacles[OBSTACLE_PLANT];
  if (!plant) {
    state.done = true;
    return;
  }
  const threat = p.lastKnownConfidence > 0 ? p.lastKnown : p.source;
  // The side of the plant away from the tap, tucked in against the leaves.
  const side = Math.sign(plant.center.x - threat.x) || 1;
  setVec3(
    state.target,
    plant.center.x + side * (plant.radii.x + 0.45 * bl),
    plant.center.y + 0.3 * bl,
    plant.center.z + plant.radii.z + 0.3 * bl,
  );
  clampToComfort(state.target, ctx.bounds, tuning);
  state.speed = 1;
  state.vigor = 1;
  state.timeout = 45;
}

/** Hidden fish come out once fear has dropped this low (and they have waited a little). */
const HIDE_UNTIL = 0.2;
const HIDE_MIN_SEC = 4;

export function stepHide(state: BehaviorState, ctx: BehaviorContext, drive: Drive): void {
  const { body, tuning, mind, perception: p } = ctx;
  const bl = tuning.bodyLength;
  drive.options.ignore = OBSTACLE_PLANT;
  if (state.stage === 0) {
    const distance = headFor(drive.heading, state.target, body, bl);
    drive.wantSpeed = Math.max(arriveSpeed(distance, state.speed, tuning), CRAWL_SPEED);
    drive.moving = true;
    drive.pitchLimit = 0.6;
    // Close enough across; the last bit of depth is made up while tucking in.
    const across = Math.hypot(body.position.x - state.target.x, body.position.z - state.target.z);
    if (distance < tuning.arriveRadius || (across < 0.8 * bl && distance < 1.5)) nextStage(state);
  } else {
    // Peek out at where the tapping came from.
    drive.heading.yaw = yawToward(p.lastKnown, body, body.yaw);
    drive.heading.pitch = 0;
    drive.turnFirst = false;
    drive.anchor.x = state.target.x;
    drive.anchor.y = state.target.y;
    drive.anchor.z = state.target.z;
    drive.anchorPull = 0.4;
    if (mind.fear < HIDE_UNTIL && state.elapsed - state.stageStart >= HIDE_MIN_SEC) {
      state.done = true;
    }
  }
  if (state.elapsed >= state.timeout) state.done = true;
}
