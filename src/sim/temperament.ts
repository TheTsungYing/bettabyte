/**
 * Inborn personality, each 0-1 with 0.5 as the middle. Phase 2 gives every fish the defaults;
 * Phase 4 derives them from the seed, and the scoring already reads them.
 */
export interface Temperament {
  /** Bold fish fear less and startle less. */
  boldness: number;
  /** Curious fish find new things more interesting. */
  curiosity: number;
  /** Active fish explore and dash more. */
  activity: number;
}

export const DEFAULT_TEMPERAMENT: Readonly<Temperament> = {
  boldness: 0.5,
  curiosity: 0.5,
  activity: 0.5,
};
