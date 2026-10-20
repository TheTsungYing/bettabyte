/**
 * Every number that shapes how the fish swims. Lengths and speeds are in body lengths (BL,
 * snout to caudal peduncle) so the feel survives a change of `bodyLength`.
 *
 * Bettas are slow, heavy-finned swimmers: most of the time they cruise at 0.5-1 BL/s or hover,
 * and a dash is only a few tail beats before they coast.
 */
export interface FishTuning {
  /** Snout to caudal peduncle, in sim units. */
  readonly bodyLength: number;

  /** At or below this speed (BL/s) the fish holds station. */
  readonly hoverSpeed: number;
  readonly cruiseSpeedMin: number;
  readonly cruiseSpeedMax: number;
  /** Hard cap (BL/s); the propulsion model tops out a little below it. */
  readonly maxSpeed: number;

  /** Forward acceleration at full thrust (BL/s^2). */
  readonly maxThrustAccel: number;
  /** Drag along the body: quadratic (per BL) and linear (per second) terms. */
  readonly quadraticDrag: number;
  readonly linearDrag: number;
  /** Decay rate (per second) of sideways velocity; keeps the fish moving where it points. */
  readonly lateralDrag: number;
  /** Cruise thrust ceiling; only a burst uses full thrust. */
  readonly cruiseThrustMax: number;
  /** Proportional gain (per second) of the cruise speed controller. */
  readonly cruiseSpeedGain: number;
  /** Pectoral braking while hovering (per second); without it a hover drifts into walls. */
  readonly hoverBrake: number;

  /** Turn-rate ceilings (rad/s) per gait. */
  readonly turnRateHover: number;
  readonly turnRateCruise: number;
  readonly turnRateBurst: number;
  readonly turnRateGlide: number;
  /** Angular acceleration limit (rad/s^2); smooths the start and end of every turn. */
  readonly turnAccel: number;
  /** Bettas rarely swim steeply; pitch is clamped to +-maxPitch (rad). */
  readonly maxPitch: number;
  readonly pitchRate: number;
  readonly pitchAccel: number;

  readonly burstBeatsMin: number;
  readonly burstBeatsMax: number;
  readonly burstTailHz: number;
  /** A glide gives way to cruising or hovering after this long even if still fast. */
  readonly maxGlideSec: number;

  /** Tail beat and pectoral flutter targets per gait: frequency (Hz) and amplitude (0-1). */
  readonly hoverTailHz: number;
  readonly hoverTailAmp: number;
  readonly cruiseTailHz: number;
  /** Extra tail-beat frequency per BL/s of cruise speed. */
  readonly cruiseTailHzPerSpeed: number;
  readonly cruiseTailAmp: number;
  readonly glideTailHz: number;
  readonly glideTailAmp: number;
  readonly hoverFinHz: number;
  readonly cruiseFinHz: number;
  readonly hoverFinFlutter: number;
  readonly cruiseFinFlutter: number;
  readonly glideFinFlutter: number;

  /** Wall comfort zone (BL); capped per axis so the tank's short depth keeps a free middle. */
  readonly wallMargin: number;
  /** Wall probe distance: a fixed part (BL) plus speed times this many seconds. */
  readonly lookAhead: number;
  readonly lookAheadSec: number;
  /** Weight of wall repulsion against the intent's own direction. */
  readonly wallWeight: number;
  /** The body centre never gets closer than this to a wall (BL); a safety net, not steering. */
  readonly skin: number;

  /** Within this distance (BL) a destination counts as reached. */
  readonly arriveRadius: number;
  /** Arrive starts slowing down this far (BL) from the destination. */
  readonly slowRadius: number;
  /** Wander: largest heading offset (rad) and how fast (Hz) the offset drifts. */
  readonly wanderYaw: number;
  readonly wanderPitch: number;
  readonly wanderRate: number;
}

export const DEFAULT_FISH_TUNING: FishTuning = {
  bodyLength: 0.3,

  hoverSpeed: 0.2,
  cruiseSpeedMin: 0.5,
  cruiseSpeedMax: 1,
  maxSpeed: 4.5,

  maxThrustAccel: 16,
  quadraticDrag: 0.75,
  linearDrag: 0.6,
  lateralDrag: 6,
  cruiseThrustMax: 0.35,
  cruiseSpeedGain: 2,
  hoverBrake: 2.5,

  turnRateHover: 0.9,
  turnRateCruise: 1.6,
  turnRateBurst: 1.2,
  turnRateGlide: 1,
  turnAccel: 4,
  maxPitch: 0.45,
  pitchRate: 0.6,
  pitchAccel: 2,

  burstBeatsMin: 2,
  burstBeatsMax: 4,
  burstTailHz: 5,
  maxGlideSec: 4,

  hoverTailHz: 0.8,
  hoverTailAmp: 0.14,
  cruiseTailHz: 1,
  cruiseTailHzPerSpeed: 1.3,
  cruiseTailAmp: 0.42,
  glideTailHz: 0.6,
  glideTailAmp: 0.06,
  hoverFinHz: 3.5,
  cruiseFinHz: 2.2,
  hoverFinFlutter: 1,
  cruiseFinFlutter: 0.45,
  glideFinFlutter: 0.15,

  wallMargin: 1.1,
  lookAhead: 0.6,
  lookAheadSec: 0.8,
  wallWeight: 3,
  skin: 0.5,

  arriveRadius: 0.5,
  slowRadius: 2,
  wanderYaw: 0.5,
  wanderPitch: 0.15,
  wanderRate: 0.15,
};
