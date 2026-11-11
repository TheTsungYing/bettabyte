/**
 * Live look of the phase 5 effects. The renderer reads it every frame; the `?debug` art panel
 * writes into it, so the owner can tune an effect while watching it. The defaults are the
 * owner's choices in docs/plans/X-plan_phase5.md; strengths are multipliers, 1 = as decided.
 */
export interface ArtTuning {
  /** The long fins: their secondary motion (ripple, lag, overshoot) and how they take light. */
  fins: {
    enabled: boolean;
    /** Ripple across the membrane. */
    ripple: number;
    /** How long (s) the fin rims trail the body. */
    lagSec: number;
    /** The overshoot spring after a hard stop or turn: natural frequency (Hz) and damping ratio. */
    springHz: number;
    springDamping: number;
    /** Light shining through the membranes from behind. */
    glow: number;
  };
  /** Light patterns from the rippling surface, on the sand, plants and the fish's back. */
  caustics: {
    enabled: boolean;
    strength: number;
    /** Pattern cells per sim unit. */
    scale: number;
    speed: number;
  };
  /** Fine grains in the sand. */
  sand: {
    grain: number;
  };
  /** Faint beams slanting down from the surface. */
  shafts: {
    enabled: boolean;
    strength: number;
  };
  /** Specks drifting in the water. */
  particles: {
    enabled: boolean;
    brightness: number;
    /** How many of them are drawn. */
    count: number;
  };
  /** The plants swaying in a gentle current. */
  plants: {
    enabled: boolean;
    sway: number;
  };
}

export const DEFAULT_ART_TUNING: Readonly<ArtTuning> = Object.freeze({
  fins: { enabled: true, ripple: 1, lagSec: 0.25, springHz: 1.5, springDamping: 0.35, glow: 1 },
  caustics: { enabled: true, strength: 1, scale: 4, speed: 1 },
  sand: { grain: 1 },
  shafts: { enabled: true, strength: 1 },
  particles: { enabled: true, brightness: 1, count: 150 },
  plants: { enabled: true, sway: 1 },
});

export function createArtTuning(): ArtTuning {
  return resetArtTuning({} as ArtTuning);
}

/** Puts every setting back to its default, keeping the same objects. */
export function resetArtTuning(art: ArtTuning): ArtTuning {
  for (const key of Object.keys(DEFAULT_ART_TUNING) as (keyof ArtTuning)[]) {
    art[key] = Object.assign(art[key] ?? {}, DEFAULT_ART_TUNING[key]) as never;
  }
  return art;
}
