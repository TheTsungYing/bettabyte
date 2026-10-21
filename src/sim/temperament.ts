import { clamp, lerp } from './math';
import { createRng } from './rng';

/**
 * Inborn personality, each 0-1 with 0.5 as the middle, fixed for the fish's life. Every fish
 * gets its own from its seed (`temperamentFromSeed`); the scoring reads them.
 */
export interface Temperament {
  /** Bold fish fear less, startle less, come closer and warm to the owner sooner. */
  boldness: number;
  /** Curious fish find new things, and corners they have not seen lately, more interesting. */
  curiosity: number;
  /** Active fish explore and dash more. */
  activity: number;
  /** Greedy fish get hungry sooner, eat more and beg more eagerly. */
  appetite: number;
}

export const TEMPERAMENT_TRAITS: readonly (keyof Temperament)[] = [
  'boldness',
  'curiosity',
  'activity',
  'appetite',
];

export const DEFAULT_TEMPERAMENT: Readonly<Temperament> = {
  boldness: 0.5,
  curiosity: 0.5,
  activity: 0.5,
  appetite: 0.5,
};

/** Seeded traits stay within this range: noticeable, never extreme. */
const TRAIT_MIN = 0.2;
const TRAIT_MAX = 0.8;
/** Mixed into the seed so the traits draw from their own stream, apart from the world's. */
const TRAIT_STREAM = 0x5bd1e995;

/**
 * Each trait is the mean of two uniform draws (most fish near the middle, a few clearly one
 * way), mapped into [TRAIT_MIN, TRAIT_MAX].
 */
export function temperamentFromSeed(seed: number): Temperament {
  const rng = createRng((seed ^ TRAIT_STREAM) >>> 0);
  const trait = () => lerp(TRAIT_MIN, TRAIT_MAX, (rng() + rng()) / 2);
  return { boldness: trait(), curiosity: trait(), activity: trait(), appetite: trait() };
}

/** 0 at the least greedy a seeded fish can be, 1 at the greediest. */
function greed(t: Readonly<Temperament>): number {
  return clamp((t.appetite - TRAIT_MIN) / (TRAIT_MAX - TRAIT_MIN), 0, 1);
}

/** Hours from a full belly to feeling hungry again: 8 for the least greedy, 6 for the greediest. */
export function hoursUntilHungry(t: Readonly<Temperament>): number {
  return 8 - 2 * greed(t);
}

/** Pellets that fill a hungry fish: 5 to 7. */
export function pelletsToFill(t: Readonly<Temperament>): number {
  return 5 + 2 * greed(t);
}
