import type { NoiseFunction2D } from 'simplex-noise';
import {
  type BehaviorName,
  type BehaviorState,
  createBehavior,
  createBehaviorOutput,
  GENTLE_SPEED,
} from './behaviors';
import { type BrainState, createBrain, stepBrain } from './brain';
import type { Daylight } from './daylight';
import type { Decor } from './decor';
import type { EventSink } from './events';
import type { FoodState } from './food';
import {
  copySwimPose,
  createGaitState,
  createSwimPose,
  type GaitState,
  type SwimPose,
  stepGait,
  turnRateFor,
} from './gait';
import { isAsleep, pickSleepSpot } from './habits';
import type { Solids } from './locomotion';
import {
  copyKinematics,
  createKinematics,
  type Kinematics,
  type LocomotionCommand,
  speedOf,
  stepLocomotion,
  type TankBounds,
} from './locomotion';
import { clamp, smoothingFactor, smoothstep, TAU, wrapAngle } from './math';
import {
  byTrust,
  cellAt,
  createMemory,
  gainTrust,
  habituate,
  loseTrust,
  type Memory,
  markPlace,
  stepMemory,
  TRUST,
} from './memory';
import { createMind, fearScale, type Mind, stepMind, wakeUp } from './mind';
import type { Nest } from './nest';
import {
  createPerception,
  noticeGlance,
  noticeSplash,
  noticeTap,
  type Perception,
  type PointerStimulus,
  senseFood,
  stepPerception,
} from './perception';
import type { Rng } from './rng';
import type { Temperament } from './temperament';
import type { FishTuning, MindTuning } from './tuning';
import type { Vec3 } from './vec3';
/**
 * The fish senses (perception), feels (mind), decides (brain, which runs a behavior), and swims
 * it through the gait and locomotion layers. `prev*` hold the previous tick for the renderer to
 * interpolate.
 */
export interface Fish {
  body: Kinematics;
  prevBody: Kinematics;
  pose: SwimPose;
  prevPose: SwimPose;
  gait: GaitState;
  perception: Perception;
  mind: Mind;
  brain: BrainState;
  behavior: BehaviorState;
  /** What it has learned over days: its owner, habits, places (ADR 0003). */
  memory: Memory;
  /**
   * Unwrapped yaw of the last ticks, newest first. The renderer bends the body by how the
   * heading changed recently: the tail still points where the head pointed a moment ago.
   */
  yawHistory: number[];
}

export const YAW_HISTORY_LENGTH = 12;

// Phases are unwrapped for interpolation; rewound together well before float precision suffers.
const PHASE_WRAP = TAU * 4096;

/** What the fish needs from the world around it. */
export interface FishContext {
  readonly rng: Rng;
  readonly noise: NoiseFunction2D;
  readonly timeSec: number;
  readonly bounds: TankBounds;
  readonly tuning: FishTuning;
  readonly mindTuning: Readonly<MindTuning>;
  readonly temperament: Readonly<Temperament>;
  readonly decor: Decor;
  readonly food: FoodState;
  readonly daylight: Readonly<Daylight>;
  readonly events: EventSink;
  readonly solids: Solids;
  readonly nest: Nest;
  /** Local wall-clock time (s). */
  readonly clockSec: number;
}

/** What reaches the fish this tick besides the pointer: taps on the glass and pellets landing. */
export interface FishInput extends PointerStimulus {
  readonly taps: readonly Readonly<Vec3>[];
  readonly tapCount: number;
  /** Where pellets splashed in this tick, if anywhere. */
  readonly splash: Readonly<Vec3> | null;
}

export function createFish(ctx: Pick<FishContext, 'rng' | 'bounds' | 'tuning'>): Fish {
  const { rng, bounds, tuning } = ctx;
  const start = {
    x: (rng() * 2 - 1) * bounds.halfWidth * 0.5,
    y: (rng() * 2 - 1) * bounds.halfHeight * 0.4,
    z: (rng() * 2 - 1) * bounds.halfDepth * 0.3,
  };
  const yaw = (rng() * 2 - 1) * Math.PI;
  return {
    body: createKinematics(start, yaw),
    prevBody: createKinematics(start, yaw),
    pose: createSwimPose(),
    prevPose: createSwimPose(),
    gait: createGaitState(tuning),
    perception: createPerception(),
    mind: createMind(),
    brain: createBrain(),
    // A short hover to begin with; the brain picks properly once it ends.
    behavior: createBehavior(start, yaw),
    memory: createMemory(),
    yawHistory: new Array<number>(YAW_HISTORY_LENGTH).fill(yaw),
  };
}

const behaviorOut = createBehaviorOutput();
const command: LocomotionCommand = {
  desiredYaw: 0,
  desiredPitch: 0,
  thrust: 0,
  maxTurnRate: 0,
  turnAccel: 0,
  brake: 0,
  reverse: 0,
  pitchLimit: 0,
  skinTop: 0,
  skinBottom: 0,
};

/** A tap anywhere wakes a sleeper with a small start; pellets only wake it this close (BL). */
const SPLASH_WAKES = 3;
/** How alarming a tap is to a fish it wakes, whatever the distance (enough for a small startle). */
const WAKING_TAP = 0.7;
/** Taps add fear fading from full beside the fish to nothing at this distance (BL). */
const TAP_FEAR_REACH = 8;
/** Pointer alarm that counts as a flick (habituating once), and where the next one is armed. */
const FLICK_ALARM = 0.3;
const FLICK_REARM = 0.15;
/** Back after this long away (s), the owner gets a greeting from a tame fish, for this long. */
const GREET_AFTER_SEC = 600;
const GREET_SEC = 30;
/** Gentle company counts within this distance (BL) of the pointer. */
const COMPANY_REACH = 3.5;
/** Good-place credit per second of gentle company, and per pinch of pellets landing. */
const COMPANY_PLACE = 1 / 60;
/** Seconds for the sleeping posture and the night pallor to come and go. */
const SLUMP_RATE = 0.7;
const PALLOR_IN_SEC = 30;
const PALLOR_OUT_SEC = 60;

/**
 * The pointer's alarm, glass taps and pellets landing: each softened by how used to it the fish
 * is (a tame fish also minds the owner's pointer less), and each getting it a little more used to
 * it. Taps and pellets may wake a sleeper.
 */
function feel(fish: Fish, ctx: FishContext, input: Readonly<FishInput>, asleep: boolean): void {
  const { perception: p, mind, body, memory: m } = fish;
  const { tuning, mindTuning: mt } = ctx;
  const flick = p.stimulus;
  if (flick >= FLICK_ALARM && m.flickArmed) {
    habituate(m, 'flick', flick);
    m.flickArmed = false;
  } else if (flick < FLICK_REARM) {
    m.flickArmed = true;
  }
  p.stimulus = flick * m.habituation.flick * byTrust(m, 1.4, 1, 0.6);
  for (let i = 0; i < input.tapCount; i++) {
    const tap = input.taps[i];
    if (!tap) continue;
    const used = m.habituation.tap;
    const alarm = noticeTap(p, tap, body, tuning, mt, used);
    habituate(m, 'tap', alarm);
    mind.tapPressure += used;
    const proximity = 1 - smoothstep(mt.tapStartleReach - 1, TAP_FEAR_REACH, p.tapDistance);
    const fear = mt.tapFear * proximity * fearScale(ctx.temperament) * used;
    mind.fear = clamp(mind.fear + fear, 0, 1);
    if (asleep) {
      wakeUp(mind);
      p.stimulus = Math.max(p.stimulus, WAKING_TAP * used);
    }
  }
  const splash = input.splash;
  if (!splash) return;
  const interest = m.habituation.splash;
  habituate(m, 'splash', 1);
  if (!asleep) {
    // Within sight it goes to see (the eat behavior); farther off it only turns to look.
    if (!noticeSplash(p, splash, body, tuning, interest)) noticeGlance(p, splash, interest);
    return;
  }
  const bl = tuning.bodyLength;
  const distance =
    Math.hypot(splash.x - body.position.x, splash.y - body.position.y, splash.z - body.position.z) /
    bl;
  if (distance < SPLASH_WAKES) wakeUp(mind);
}

/**
 * Lying on a leaf: the body eases onto its perch, the leaf taking the place of the fins'
 * station-keeping. Velocity bleeds off at the same rate so the renderer's interpolation agrees.
 */
function settle(body: Kinematics, anchor: Readonly<Vec3>, pull: number, dtSec: number): void {
  const f = smoothingFactor(pull, dtSec);
  const p = body.position;
  p.x += (anchor.x - p.x) * f;
  p.y += (anchor.y - p.y) * f;
  p.z += (anchor.z - p.z) * f;
  body.velocity.x *= 1 - f;
  body.velocity.y *= 1 - f;
  body.velocity.z *= 1 - f;
}

/**
 * What this tick taught the fish about its owner: a scare or a run of taps costs trust, gentle
 * company earns some (and marks the place), rough motion nearby wears it down.
 */
function learn(fish: Fish, ctx: FishContext, before: BehaviorName, dtSec: number): void {
  const { memory: m, perception: p, brain, behavior } = fish;
  if (brain.startled > 0) {
    loseTrust(m, TRUST.scare * brain.startled);
    m.lastScareClock = ctx.clockSec;
  }
  if (behavior.name === 'hide' && before !== 'hide') loseTrust(m, TRUST.hide);
  if (p.roughness > 0) loseTrust(m, TRUST.rough * p.roughness * dtSec);
  const attending = behavior.name === 'watch' || behavior.name === 'beg';
  const company =
    attending &&
    p.sense === 'seen' &&
    p.present &&
    p.pointerSpeed < GENTLE_SPEED &&
    p.distance < COMPANY_REACH;
  if (company) {
    gainTrust(m, TRUST.company * dtSec, ctx.clockSec, ctx.temperament);
    markPlace(m, cellAt(p.pointer.x, p.pointer.y, ctx.bounds), COMPANY_PLACE * dtSec);
  }
}

function recordYaw(fish: Fish): void {
  const history = fish.yawHistory;
  const latest = (history[0] ?? 0) + wrapAngle(fish.body.yaw - fish.prevBody.yaw);
  history.copyWithin(1, 0, history.length - 1);
  history[0] = latest;
}

function rewindPhases(fish: Fish): void {
  if (fish.pose.tailPhase > PHASE_WRAP) {
    fish.pose.tailPhase -= PHASE_WRAP;
    fish.prevPose.tailPhase -= PHASE_WRAP;
  }
  if (fish.pose.finPhase > PHASE_WRAP) {
    fish.pose.finPhase -= PHASE_WRAP;
    fish.prevPose.finPhase -= PHASE_WRAP;
  }
}

export function stepFish(
  fish: Fish,
  ctx: FishContext,
  input: Readonly<FishInput>,
  dtSec: number,
): void {
  const { tuning } = ctx;
  const mind = fish.mind;
  copyKinematics(fish.prevBody, fish.body);
  copySwimPose(fish.prevPose, fish.pose);

  const asleep = isAsleep(fish.behavior);
  const speed = speedOf(fish.body) / tuning.bodyLength;
  stepPerception(fish.perception, input, fish.body, tuning, ctx.mindTuning, ctx.rng, dtSec, asleep);
  senseFood(fish.perception, ctx.food.pellets, fish.body, tuning, ctx.mindTuning, asleep);
  feel(fish, ctx, input, asleep);
  const m = fish.memory;
  if (fish.perception.returned && fish.perception.awaySec >= GREET_AFTER_SEC) {
    m.greetSec = GREET_SEC;
  }

  // Tonight's bed is chosen as drowsiness sets in, and forgotten in the morning.
  const circadian = ctx.daylight.circadian;
  if (circadian.sleepiness > 0.15 && mind.sleepSpot < 0) {
    mind.sleepSpot = pickSleepSpot(ctx.rng, ctx.decor);
  } else if (circadian.sleepiness === 0 && fish.behavior.name !== 'sleep') {
    mind.sleepSpot = -1;
  }

  stepMind(
    fish.mind,
    {
      perception: fish.perception,
      speed,
      gait: fish.gait.name,
      resting: fish.behavior.name === 'rest',
      attending: fish.behavior.name === 'watch' || fish.behavior.name === 'investigate',
      temperament: ctx.temperament,
      tuning: ctx.mindTuning,
      asleep,
      circadianSleepiness: circadian.sleepiness,
      roughFearScale: byTrust(m, 1.3, 1, 0.7),
    },
    dtSec,
  );
  const before = fish.behavior.name;
  stepBrain(
    fish.brain,
    fish.behavior,
    {
      ...ctx,
      circadian,
      light: ctx.daylight.level,
      body: fish.body,
      gait: fish.gait,
      perception: fish.perception,
      mind: fish.mind,
      memory: m,
    },
    dtSec,
    behaviorOut,
  );
  learn(fish, ctx, before, dtSec);
  const p = fish.body.position;
  stepMemory(m, asleep ? -1 : cellAt(p.x, p.y, ctx.bounds), ctx.clockSec, dtSec);
  stepGait(fish.gait, fish.pose, behaviorOut.request, speed, tuning, ctx.rng, dtSec);

  command.desiredYaw = behaviorOut.desiredYaw;
  command.desiredPitch = behaviorOut.desiredPitch;
  command.thrust = fish.gait.thrust;
  command.maxTurnRate = turnRateFor(fish.gait.name, tuning) * behaviorOut.vigor;
  command.turnAccel = tuning.turnAccel * behaviorOut.vigor;
  command.brake = fish.gait.name === 'hover' ? tuning.hoverBrake : 0;
  command.reverse = behaviorOut.reverse;
  command.pitchLimit = behaviorOut.pitchLimit;
  command.skinTop = behaviorOut.skinTop;
  command.skinBottom = behaviorOut.skinBottom;
  stepLocomotion(fish.body, command, tuning, ctx.bounds, dtSec, ctx.solids);
  if (behaviorOut.anchorPull > 0) {
    settle(fish.body, behaviorOut.anchor, behaviorOut.anchorPull, dtSec);
    ctx.solids.pushOut(fish.body.position, fish.body.velocity);
  }

  const pose = fish.pose;
  pose.slump += (behaviorOut.slump - pose.slump) * smoothingFactor(SLUMP_RATE, dtSec);
  const pale = fish.behavior.name === 'sleep' ? (isAsleep(fish.behavior) ? 1 : 0.5) : 0;
  const pallorSec = pale > pose.pallor ? PALLOR_IN_SEC : PALLOR_OUT_SEC;
  pose.pallor += (pale - pose.pallor) * smoothingFactor(1 / pallorSec, dtSec);
  recordYaw(fish);
  rewindPhases(fish);
}
