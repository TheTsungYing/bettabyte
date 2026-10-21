import type { GaitName } from './gait';
import { clamp, smoothingFactor } from './math';
import type { Perception } from './perception';
import type { Temperament } from './temperament';
import type { MindTuning } from './tuning';

/** Needs and moods, each 0-1. */
export interface Mind {
  /** Need: drains with swimming, recovers while still and faster while resting. */
  energy: number;
  /** Mood: jumps on a startle, rises while the pointer is rough nearby, fades in seconds. */
  fear: number;
  /** Mood: follows how interesting the sensed pointer is; lingers a while after it is gone. */
  curiosity: number;
  /** How much the pointer still has to offer: used up by watching, restored by time spent on other things. */
  novelty: number;
}

export function createMind(): Mind {
  return { energy: 1, fear: 0, curiosity: 0.3, novelty: 1 };
}

/** Bold fish fear less: x1.4 at boldness 0, x1 at 0.5, x0.6 at 1. */
export function fearScale(t: Readonly<Temperament>): number {
  return 1.4 - 0.8 * t.boldness;
}

/** Novelty is partly restored by a sudden flick of a pointer that was getting boring. */
const NEWS_STIMULUS = 0.4;
const NEWS_RETURN = 0.5;
/** Per second while the flick lasts. */
const NEWS_FLICK_RATE = 3;
/** The lateral line is a vaguer, less interesting signal than sight. */
const FELT_INTEREST = 0.6;

export function addStartleFear(
  mind: Mind,
  t: Readonly<Temperament>,
  mt: Readonly<MindTuning>,
): void {
  mind.fear = clamp(mind.fear + mt.startleFear * fearScale(t), 0, 1);
}

export interface MindInput {
  readonly perception: Readonly<Perception>;
  /** Current speed, BL/s. */
  readonly speed: number;
  readonly gait: GaitName;
  readonly resting: boolean;
  /** Paying attention to the pointer (watching or investigating it): this is what bores. */
  readonly attending: boolean;
  readonly temperament: Readonly<Temperament>;
  readonly tuning: Readonly<MindTuning>;
}

export function stepMind(mind: Mind, input: MindInput, dtSec: number): void {
  const { perception: p, temperament: t, tuning: mt } = input;

  let drain = mt.energyDrain + mt.energyDrainPerSpeed * input.speed;
  if (input.gait === 'burst') drain += mt.energyDrainBurst;
  let recover = 0;
  if (input.resting) recover = mt.energyRecoverRest;
  else if (input.gait === 'hover') recover = mt.energyRecoverHover;
  mind.energy = clamp(mind.energy + (recover - drain) * dtSec, 0, 1);

  mind.fear *= 0.5 ** (dtSec / mt.fearHalfLife);
  mind.fear = clamp(mind.fear + p.roughness * mt.roughFear * fearScale(t) * dtSec, 0, 1);

  if (input.attending && p.sense === 'seen') mind.novelty -= mt.noveltyDrain * dtSec;
  else mind.novelty += (1 - mind.novelty) * smoothingFactor(1 / mt.noveltyRecoveryTau, dtSec);
  if (p.returned) mind.novelty += (1 - mind.novelty) * NEWS_RETURN;
  if (p.stimulus > NEWS_STIMULUS)
    mind.novelty += (1 - mind.novelty) * smoothingFactor(NEWS_FLICK_RATE, dtSec);
  mind.novelty = clamp(mind.novelty, 0, 1);

  if (p.sense === 'none') {
    mind.curiosity *= 0.5 ** (dtSec / mt.curiosityHalfLife);
  } else {
    const strength = p.sense === 'seen' ? 1 : FELT_INTEREST;
    const interest = clamp(mind.novelty * strength * mt.curiosityGain * (0.5 + t.curiosity), 0, 1);
    const rate = interest > mind.curiosity ? mt.curiosityRise : mt.curiosityFall;
    mind.curiosity += (interest - mind.curiosity) * smoothingFactor(rate, dtSec);
  }
}
