import type { NoiseFunction2D } from 'simplex-noise';
import { type BehaviorState, createBehavior, createBehaviorOutput } from './behaviors';
import { type BrainState, createBrain, stepBrain } from './brain';
import {
  copySwimPose,
  createGaitState,
  createSwimPose,
  type GaitState,
  type SwimPose,
  stepGait,
  turnRateFor,
} from './gait';
import {
  copyKinematics,
  createKinematics,
  type Kinematics,
  type LocomotionCommand,
  speedOf,
  stepLocomotion,
  type TankBounds,
} from './locomotion';
import { TAU, wrapAngle } from './math';
import { createMind, type Mind, stepMind } from './mind';
import {
  createPerception,
  type Perception,
  type PointerStimulus,
  stepPerception,
} from './perception';
import type { Rng } from './rng';
import type { Temperament } from './temperament';
import type { FishTuning, MindTuning } from './tuning';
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
}

export function createFish(ctx: FishContext): Fish {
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
};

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
  input: Readonly<PointerStimulus>,
  dtSec: number,
): void {
  const { tuning } = ctx;
  copyKinematics(fish.prevBody, fish.body);
  copySwimPose(fish.prevPose, fish.pose);

  const speed = speedOf(fish.body) / tuning.bodyLength;
  stepPerception(fish.perception, input, fish.body, tuning, ctx.mindTuning, ctx.rng, dtSec);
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
    },
    dtSec,
  );
  stepBrain(
    fish.brain,
    fish.behavior,
    {
      ...ctx,
      body: fish.body,
      gait: fish.gait,
      perception: fish.perception,
      mind: fish.mind,
    },
    dtSec,
    behaviorOut,
  );
  stepGait(fish.gait, fish.pose, behaviorOut.request, speed, tuning, ctx.rng, dtSec);

  command.desiredYaw = behaviorOut.desiredYaw;
  command.desiredPitch = behaviorOut.desiredPitch;
  command.thrust = fish.gait.thrust;
  command.maxTurnRate = turnRateFor(fish.gait.name, tuning) * behaviorOut.vigor;
  command.turnAccel = tuning.turnAccel * behaviorOut.vigor;
  command.brake = fish.gait.name === 'hover' ? tuning.hoverBrake : 0;
  command.reverse = behaviorOut.reverse;
  stepLocomotion(fish.body, command, tuning, ctx.bounds, dtSec);
  recordYaw(fish);
  rewindPhases(fish);
}
