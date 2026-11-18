import type { GaitName } from './gait';
import { clamp, smoothingFactor, smoothstep } from './math';
import type { Perception } from './perception';
import { hoursUntilHungry, pelletsToFill, type Temperament } from './temperament';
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
  /** Need: rises for hours after a meal (slower asleep); each pellet takes some away. */
  hunger: number;
  /** Need: breath held since the last gulp of air at the surface (the labyrinth organ). */
  air: number;
  /** This breath's pace (x the base rate); varies a little from one breath to the next. */
  airPace: number;
  /** Need: the circadian sleepiness, held down for a few minutes after being woken at night. */
  sleepiness: number;
  /** Seconds since the fish last finished a rest; a daytime lie-down is due after `restDue`. */
  sinceRest: number;
  restDue: number;
  /** Seconds since something woke the fish from sleep. */
  awokenSec: number;
  /** Tonight's sleeping place (index into the decor's perches), or -1 until the fish gets drowsy. */
  sleepSpot: number;
  /** Recent glass taps, decaying; a run of them sends the fish into hiding. */
  tapPressure: number;
  /** Mood: 1 on swallowing a pellet, gone within a minute; it keeps looking where the food was. */
  foodSearch: number;
  /**
   * Need: how much of a meal is in the belly right now. Each pellet adds a share (5-7 fill it);
   * once the meal is over it empties within the hour. Hunger decides whether to go looking for food; fullness decides
   * whether to take food that is right there. Not saved: a restart at worst lets the fish eat
   * one more helping.
   */
  fullness: number;
}

/** Fullness at which the fish is stuffed and leaves the rest of the food alone. */
const STUFFED = 0.9;
/** Seconds a stuffed belly takes to empty. */
const FULLNESS_FADE_SEC = 3600;

/** How long (s) a fish goes on looking for more after its last pellet. */
const FOOD_SEARCH_SEC = 50;

/** Stand-in for "long ago": finite, so state survives a JSON round trip. */
const LONG_AGO = 1e9;

export function createMind(): Mind {
  return {
    energy: 1,
    fear: 0,
    curiosity: 0.3,
    novelty: 1,
    // Without a saved memory (a first launch, or Lively's disk cache off) start a little peckish.
    hunger: 0.5,
    air: 0.3,
    airPace: 1,
    sleepiness: 0,
    sinceRest: 0,
    restDue: 900,
    awokenSec: LONG_AGO,
    sleepSpot: -1,
    tapPressure: 0,
    foodSearch: 0,
    fullness: 0,
  };
}

/** Hunger per second for this fish: `hungerRate` is an 8-hour fish; greedy ones are quicker. */
export function hungerRateFor(mt: Readonly<MindTuning>, t: Readonly<Temperament>): number {
  return (mt.hungerRate * 8) / hoursUntilHungry(t);
}

/**
 * A fish eats a pellet: hunger drops by a pellet's worth (`pelletSatiety` fills in 5-6), and
 * the belly fills by its share of `pelletsToFill`.
 */
export function eatPellet(mind: Mind, mt: Readonly<MindTuning>, t: Readonly<Temperament>): void {
  mind.hunger = clamp(mind.hunger - (mt.pelletSatiety * 5.5) / pelletsToFill(t), 0, 1);
  mind.fullness = clamp(mind.fullness + 1 / pelletsToFill(t), 0, 1);
  mind.foodSearch = 1;
}

/** Too full to take another pellet, however close it is. */
export function isStuffed(mind: Readonly<Mind>): boolean {
  return mind.fullness >= STUFFED;
}

/** A gulp of air at the surface; the next breath's pace varies by +-20%. */
export function gulpAir(mind: Mind, roll: number): void {
  mind.air = 0;
  mind.airPace = 0.8 + 0.4 * roll;
}

/** Ends a rest: the next daytime lie-down falls due 10-20 minutes later (with the default tuning). */
export function finishRest(mind: Mind, mt: Readonly<MindTuning>, roll: number): void {
  mind.sinceRest = 0;
  mind.restDue = mt.restEveryMin + roll * (mt.restEveryMax - mt.restEveryMin);
}

/** Woken at night: sleepiness stays down for a few minutes. */
export function wakeUp(mind: Mind): void {
  mind.awokenSec = 0;
}

/**
 * Catching up after a long gap (the wallpaper was paused for hours): needs move on by the time
 * that passed, moods and the moment's attention are gone, and the fish is rested.
 */
export function catchUpMind(
  mind: Mind,
  gapSec: number,
  mt: Readonly<MindTuning>,
  t: Readonly<Temperament>,
): void {
  mind.hunger = clamp(mind.hunger + hungerRateFor(mt, t) * gapSec, 0, 1);
  mind.fullness = Math.max(mind.fullness - gapSec / FULLNESS_FADE_SEC, 0);
  mind.air = clamp(mind.air, 0, 0.5);
  mind.energy = 1;
  mind.fear = 0;
  mind.curiosity = 0.3;
  mind.novelty = 1;
  // Rested means the next lie-down is a full interval away; counting the gap as time spent
  // awake would send the fish straight to a leaf every time the owner comes back to the desktop.
  mind.sinceRest = 0;
  mind.awokenSec = LONG_AGO;
  mind.tapPressure = 0;
  mind.foodSearch = 0;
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

/** A startle frightens the fish; a flinch (`size` below 1) only a little. */
export function addStartleFear(
  mind: Mind,
  t: Readonly<Temperament>,
  mt: Readonly<MindTuning>,
  size = 1,
): void {
  mind.fear = clamp(mind.fear + mt.startleFear * fearScale(t) * size, 0, 1);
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
  /** Settled in sleep: needs slow down. */
  readonly asleep: boolean;
  /** Sleepiness the time of day calls for (from the circadian clock). */
  readonly circadianSleepiness: number;
  /** How much rough motion frightens this fish (shy fish more, tame fish less); 1 = a stranger. */
  readonly roughFearScale: number;
}

export function stepMind(mind: Mind, input: MindInput, dtSec: number): void {
  const { perception: p, temperament: t, tuning: mt } = input;

  let drain = mt.energyDrain + mt.energyDrainPerSpeed * input.speed;
  if (input.gait === 'burst') drain += mt.energyDrainBurst;
  let recover = 0;
  if (input.resting) recover = mt.energyRecoverRest;
  else if (input.gait === 'hover') recover = mt.energyRecoverHover;
  mind.energy = clamp(mind.energy + (recover - drain) * dtSec, 0, 1);

  const slow = input.asleep ? mt.asleepNeedFactor : 1;
  mind.hunger = clamp(mind.hunger + hungerRateFor(mt, t) * slow * dtSec, 0, 1);
  const breathe = input.asleep ? mt.airRateAsleep : mt.airRate + mt.airRatePerSpeed * input.speed;
  mind.air = clamp(mind.air + breathe * mind.airPace * dtSec, 0, 1);

  mind.awokenSec += dtSec;
  const roused = 1 - smoothstep(mt.wakeHoldSec, mt.wakeHoldSec + mt.wakeFadeSec, mind.awokenSec);
  mind.sleepiness = input.circadianSleepiness * (1 - roused);
  // The urge to lie down keeps building through a rest (so the rest is not cut short); it is
  // reset when the rest ends (`finishRest`), and by a night's sleep.
  mind.sinceRest = input.asleep ? 0 : mind.sinceRest + dtSec;
  mind.tapPressure *= 0.5 ** (dtSec / mt.tapPressureHalfLife);
  mind.foodSearch = Math.max(mind.foodSearch - dtSec / FOOD_SEARCH_SEC, 0);
  // The belly empties once the meal is over: emptying while still eating would let a fish that
  // just got stuffed slip back under and take one more pellet.
  if (mind.foodSearch === 0) {
    mind.fullness = Math.max(mind.fullness - dtSec / FULLNESS_FADE_SEC, 0);
  }

  mind.fear *= 0.5 ** (dtSec / mt.fearHalfLife);
  const rough = p.roughness * mt.roughFear * fearScale(t) * input.roughFearScale;
  mind.fear = clamp(mind.fear + rough * dtSec, 0, 1);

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
