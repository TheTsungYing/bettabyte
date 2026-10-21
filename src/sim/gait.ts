import { clamp, smoothingFactor, TAU } from './math';
import type { Rng } from './rng';
import type { FishTuning } from './tuning';

/**
 * How the fish is swimming right now. A burst is always followed by a glide; hovering and
 * cruising are where a betta spends most of its time.
 */
export type GaitName = 'hover' | 'cruise' | 'burst' | 'glide';

export const GAIT_NAMES: readonly GaitName[] = ['hover', 'cruise', 'burst', 'glide'];

export interface GaitState {
  name: GaitName;
  /** Seconds spent in the current gait. */
  elapsed: number;
  /** Planned length of the current burst (s). */
  burstSec: number;
  /** Thrust applied this tick, 0-1. */
  thrust: number;
  tailHz: number;
  finHz: number;
}

/** What the renderer animates: tail undulation and pectoral flutter. Phases are unwrapped radians. */
export interface SwimPose {
  tailPhase: number;
  /** 0 = still body, 1 = full burst stroke. */
  tailAmplitude: number;
  finPhase: number;
  /** Pectoral fin flutter strength, 0-1. */
  finFlutter: number;
  /** Lying still, 0-1: fins relaxed, body tilted a little (1 = asleep). */
  slump: number;
  /** Night colours, 0-1: a sleeping betta pales. */
  pallor: number;
}

/** What the intent layer asks of the gait layer each tick. */
export interface GaitRequest {
  /** Desired speed, BL/s. */
  speed: number;
  /** Start a burst now (ignored while already bursting, and while gliding unless `burstBeats` is set). */
  burst: boolean;
  /** Tail beats for this burst; 0 picks a random count. A set count also cuts a glide short (a startle). */
  burstBeats?: number;
  /** Lying still, 0-1: a resting or sleeping fish fans its pectorals slowly and barely moves its tail. */
  calm?: number;
  /** Worked up, 0-1: a begging fish beats its tail fast and wide while holding its place. */
  excite?: number;
}

export function createGaitState(tuning: FishTuning): GaitState {
  return {
    name: 'hover',
    elapsed: 0,
    burstSec: 0,
    thrust: 0,
    tailHz: tuning.hoverTailHz,
    finHz: tuning.hoverFinHz,
  };
}

export function createSwimPose(): SwimPose {
  return { tailPhase: 0, tailAmplitude: 0, finPhase: 0, finFlutter: 0, slump: 0, pallor: 0 };
}

export function copySwimPose(out: SwimPose, from: Readonly<SwimPose>): void {
  out.tailPhase = from.tailPhase;
  out.tailAmplitude = from.tailAmplitude;
  out.finPhase = from.finPhase;
  out.finFlutter = from.finFlutter;
  out.slump = from.slump;
  out.pallor = from.pallor;
}

export function turnRateFor(gait: GaitName, tuning: FishTuning): number {
  switch (gait) {
    case 'hover':
      return tuning.turnRateHover;
    case 'cruise':
      return tuning.turnRateCruise;
    case 'burst':
      return tuning.turnRateBurst;
    case 'glide':
      return tuning.turnRateGlide;
  }
}

function enter(gait: GaitState, name: GaitName): void {
  gait.name = name;
  gait.elapsed = 0;
}

function nextGait(
  gait: GaitState,
  request: Readonly<GaitRequest>,
  speed: number,
  tuning: FishTuning,
  rng: Rng,
): void {
  // Hysteresis between hovering and cruising so the fish does not flicker between them.
  const wantsToMove = request.speed > tuning.hoverSpeed * 1.5;
  const wantsToStop = request.speed < tuning.hoverSpeed;
  const beats = request.burstBeats ?? 0;
  const forced = request.burst && beats > 0;
  if (forced && gait.name === 'glide') {
    gait.burstSec = beats / tuning.burstTailHz;
    enter(gait, 'burst');
    return;
  }
  switch (gait.name) {
    case 'hover':
    case 'cruise':
      if (request.burst) {
        const span = tuning.burstBeatsMax - tuning.burstBeatsMin + 1;
        const count = forced ? beats : tuning.burstBeatsMin + Math.floor(rng() * span);
        gait.burstSec = count / tuning.burstTailHz;
        enter(gait, 'burst');
      } else if (gait.name === 'hover' && wantsToMove) {
        enter(gait, 'cruise');
      } else if (gait.name === 'cruise' && wantsToStop) {
        // Still moving: stop beating and coast to a halt instead of braking with the tail.
        enter(gait, speed > tuning.hoverSpeed * 2 ? 'glide' : 'hover');
      }
      return;
    case 'burst':
      if (gait.elapsed >= gait.burstSec) enter(gait, 'glide');
      return;
    case 'glide': {
      const slowEnough = speed <= Math.max(request.speed, tuning.hoverSpeed);
      if (slowEnough || gait.elapsed >= tuning.maxGlideSec) {
        enter(gait, wantsToMove ? 'cruise' : 'hover');
      }
      return;
    }
  }
}

/** Tail beat of a fish begging on the spot: quick and wide, but no thrust. */
const EXCITED_TAIL_HZ = 2.6;
const EXCITED_TAIL_AMP = 0.55;

function cruiseThrust(target: number, speed: number, tuning: FishTuning): number {
  // Feed-forward against drag at the target speed, plus a proportional correction.
  const hold = tuning.quadraticDrag * target * target + tuning.linearDrag * target;
  const correct = tuning.cruiseSpeedGain * (target - speed);
  return clamp((hold + correct) / tuning.maxThrustAccel, 0, tuning.cruiseThrustMax);
}

/**
 * Picks the gait for this tick and advances the swim pose. `speed` is the current speed in
 * BL/s. Returns nothing; read `gait.thrust` and `turnRateFor(gait.name)` afterwards.
 */
export function stepGait(
  gait: GaitState,
  pose: SwimPose,
  request: Readonly<GaitRequest>,
  speed: number,
  tuning: FishTuning,
  rng: Rng,
  dtSec: number,
): void {
  gait.elapsed += dtSec;
  nextGait(gait, request, speed, tuning, rng);

  let tailHz: number;
  let tailAmp: number;
  let finHz: number;
  let flutter: number;
  switch (gait.name) {
    case 'hover':
      gait.thrust = 0;
      tailHz = tuning.hoverTailHz;
      tailAmp = tuning.hoverTailAmp;
      finHz = tuning.hoverFinHz;
      flutter = tuning.hoverFinFlutter;
      break;
    case 'cruise': {
      const target = Math.max(request.speed, tuning.hoverSpeed);
      gait.thrust = cruiseThrust(target, speed, tuning);
      tailHz = tuning.cruiseTailHz + tuning.cruiseTailHzPerSpeed * speed;
      tailAmp = tuning.cruiseTailAmp * clamp(0.6 + 0.4 * speed, 0.6, 1.2);
      finHz = tuning.cruiseFinHz;
      flutter = tuning.cruiseFinFlutter;
      break;
    }
    case 'burst':
      gait.thrust = 1;
      tailHz = tuning.burstTailHz;
      tailAmp = 1;
      finHz = tuning.cruiseFinHz;
      flutter = 0;
      break;
    case 'glide':
      gait.thrust = 0;
      tailHz = tuning.glideTailHz;
      tailAmp = tuning.glideTailAmp;
      finHz = tuning.cruiseFinHz;
      flutter = tuning.glideFinFlutter;
      break;
  }

  const calm = clamp(request.calm ?? 0, 0, 1);
  if (gait.name === 'hover' && calm > 0) {
    tailAmp *= 1 - 0.7 * calm;
    finHz *= 1 - 0.65 * calm;
    flutter *= 1 - 0.5 * calm;
  }

  const excite = clamp(request.excite ?? 0, 0, 1);
  if (excite > 0 && (gait.name === 'hover' || gait.name === 'cruise')) {
    tailHz += (EXCITED_TAIL_HZ - tailHz) * excite;
    tailAmp = Math.max(tailAmp, tailAmp + (EXCITED_TAIL_AMP - tailAmp) * excite);
    flutter = Math.max(flutter, excite);
  }

  // A burst snaps in within a beat; everything else eases so the tail never pops.
  const ampRate = tailAmp > pose.tailAmplitude ? (gait.name === 'burst' ? 12 : 4) : 2.5;
  pose.tailAmplitude += (tailAmp - pose.tailAmplitude) * smoothingFactor(ampRate, dtSec);
  pose.finFlutter += (flutter - pose.finFlutter) * smoothingFactor(4, dtSec);
  gait.tailHz += (tailHz - gait.tailHz) * smoothingFactor(gait.name === 'burst' ? 15 : 4, dtSec);
  gait.finHz += (finHz - gait.finHz) * smoothingFactor(4, dtSec);
  pose.tailPhase += TAU * gait.tailHz * dtSec;
  pose.finPhase += TAU * gait.finHz * dtSec;
}
