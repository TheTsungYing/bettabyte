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
} from './locomotion';
import { TAU, wrapAngle } from './math';
import {
  chooseIntent,
  createIntent,
  type IntentContext,
  type IntentOutput,
  type IntentState,
  stepIntent,
} from './wander';

/**
 * The fish as three layers: intent (what to do, Phase 2 replaces it), gait (how to swim it) and
 * locomotion (the body). `prev*` hold the previous tick for the renderer to interpolate.
 */
export interface Fish {
  body: Kinematics;
  prevBody: Kinematics;
  pose: SwimPose;
  prevPose: SwimPose;
  gait: GaitState;
  intent: IntentState;
  /**
   * Unwrapped yaw of the last ticks, newest first. The renderer bends the body by how the
   * heading changed recently: the tail still points where the head pointed a moment ago.
   */
  yawHistory: number[];
}

export const YAW_HISTORY_LENGTH = 12;

// Phases are unwrapped for interpolation; rewound together well before float precision suffers.
const PHASE_WRAP = TAU * 4096;

export function createFish(ctx: IntentContext): Fish {
  const { rng, bounds, tuning } = ctx;
  const start = {
    x: (rng() * 2 - 1) * bounds.halfWidth * 0.5,
    y: (rng() * 2 - 1) * bounds.halfHeight * 0.4,
    z: (rng() * 2 - 1) * bounds.halfDepth * 0.3,
  };
  const yaw = (rng() * 2 - 1) * Math.PI;
  const body = createKinematics(start, yaw);
  const fish: Fish = {
    body,
    prevBody: createKinematics(start, yaw),
    pose: createSwimPose(),
    prevPose: createSwimPose(),
    gait: createGaitState(tuning),
    intent: createIntent(start, yaw),
    yawHistory: new Array<number>(YAW_HISTORY_LENGTH).fill(yaw),
  };
  chooseIntent(fish.intent, ctx, body);
  return fish;
}

const intentOut: IntentOutput = {
  desiredYaw: 0,
  desiredPitch: 0,
  vigor: 1,
  request: { speed: 0, burst: false },
};
const command: LocomotionCommand = {
  desiredYaw: 0,
  desiredPitch: 0,
  thrust: 0,
  maxTurnRate: 0,
  turnAccel: 0,
  brake: 0,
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

export function stepFish(fish: Fish, ctx: IntentContext, dtSec: number): void {
  const { tuning } = ctx;
  copyKinematics(fish.prevBody, fish.body);
  copySwimPose(fish.prevPose, fish.pose);

  stepIntent(fish.intent, ctx, fish.body, fish.gait, dtSec, intentOut);
  const speed = speedOf(fish.body) / tuning.bodyLength;
  stepGait(fish.gait, fish.pose, intentOut.request, speed, tuning, ctx.rng, dtSec);

  command.desiredYaw = intentOut.desiredYaw;
  command.desiredPitch = intentOut.desiredPitch;
  command.thrust = fish.gait.thrust;
  command.maxTurnRate = turnRateFor(fish.gait.name, tuning) * intentOut.vigor;
  command.turnAccel = tuning.turnAccel * intentOut.vigor;
  command.brake = fish.gait.name === 'hover' ? tuning.hoverBrake : 0;
  stepLocomotion(fish.body, command, tuning, ctx.bounds, dtSec);
  recordYaw(fish);
  rewindPhases(fish);
}
