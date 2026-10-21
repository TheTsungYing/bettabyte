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
  /** Backward acceleration (BL/s^2) when sculling in reverse; against the hover brake it tops out near 0.5 BL/s. */
  readonly reverseAccel: number;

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
  reverseAccel: 1.5,

  turnRateHover: 2,
  turnRateCruise: 3.5,
  turnRateBurst: 5,
  turnRateGlide: 2.5,
  turnAccel: 14,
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

/**
 * Every number that shapes what the fish notices, feels and chooses. Speeds of the pointer are
 * measured along the front glass in BL/s; times in seconds. The fields marked "debug slider" are
 * mutable so the debug panel can tune them live; the sim reads them every tick.
 */
export interface MindTuning {
  /** Full angle of the field of view (rad); the rest, straight behind, is the blind spot. */
  fieldOfView: number;
  /** Lateral line reach (BL) and the pointer speeds (BL/s) where it starts and saturates. */
  lateralRange: number;
  lateralSpeedMin: number;
  lateralSpeedMax: number;
  /** How far off (rad, either way) the lateral line may place a disturbance. */
  lateralBlur: number;
  /** Below this speed (BL/s) the pointer counts as still. */
  moveSpeed: number;
  /** A pointer still for this long is treated as gone (the owner may have left the screen). */
  stillTimeout: number;
  /** Confidence in the last known position halves this often while nothing is sensed. */
  lastKnownHalfLife: number;
  /** Time constant of the pointer's "usual" speed; a stimulus is a jump above it. */
  calmSpeedTau: number;
  /** Sudden speed (BL/s) where a pointer starts to look alarming, and where it is as bad as it gets. */
  startleSpeedMin: number;
  startleSpeedMax: number;
  /** Pointer speeds (BL/s, sudden or not) where motion nearby starts to feel rough, and saturates. */
  roughSpeedMin: number;
  roughSpeedMax: number;
  /** Seen motion only alarms within this distance (BL). */
  startleReach: number;
  /** Stimulus x sensitivity needed to startle, and the pause after a startle before another. */
  startleThreshold: number;
  /** A tap below the startle threshold but above this makes the fish flinch. */
  flinchThreshold: number;
  startleRefractory: number;
  /** Debug slider: multiplier on how easily the fish startles. */
  startleSensitivity: number;

  fearHalfLife: number;
  /** Fear added by a startle, before temperament. */
  startleFear: number;
  /** Fear added per second by roughness 1; against the fear half-life it settles near 3x this. */
  roughFear: number;
  /** Curiosity halves this often while nothing is sensed. */
  curiosityHalfLife: number;
  /** Rates (per second) at which curiosity follows interest up and down while something is sensed. */
  curiosityRise: number;
  curiosityFall: number;
  /** Debug slider: multiplier on how interesting things are. */
  curiosityGain: number;
  /** Novelty lost per second while watching the pointer, and the time constant of its recovery. */
  noveltyDrain: number;
  noveltyRecoveryTau: number;
  /** Absent this long, the pointer is news again when it returns. */
  noveltyReturnAfter: number;

  /** Energy per second: base cost, cost per BL/s, extra while bursting, recovery while still or resting. */
  energyDrain: number;
  energyDrainPerSpeed: number;
  energyDrainBurst: number;
  energyRecoverHover: number;
  energyRecoverRest: number;

  /** Debug slider: softmax temperature. Low = always the best score; high = more whimsical. */
  temperature: number;
  /** The current behavior's score is multiplied by this when comparing (hysteresis). */
  inertia: number;
  /** Another behavior must beat the current one by this much (after inertia) to interrupt it. */
  switchMargin: number;
  /** How often (s) a running behavior is reconsidered once its minimum time has passed. */
  decisionInterval: number;

  /** Debug slider: preferred distance (BL) from the pointer while watching it. */
  watchDistance: number;

  /** Hunger per second; from full it takes about 8 hours to start feeling hungry. */
  hungerRate: number;
  /** Hunger a pellet takes away; five or six fill a hungry fish. */
  pelletSatiety: number;
  /** Hunger and breath build this much slower while asleep. */
  asleepNeedFactor: number;
  /** Breath held per second awake (plus per BL/s of speed) and asleep; tuned so the fish surfaces every 3-6 minutes awake and every 20-30 asleep. */
  airRate: number;
  airRatePerSpeed: number;
  airRateAsleep: number;
  /** A daytime lie-down falls due this many seconds after the last rest (picked between the two). */
  restEveryMin: number;
  restEveryMax: number;
  /** Woken at night: sleepiness stays down this long, then returns over the fade. */
  wakeHoldSec: number;
  wakeFadeSec: number;
  /** A tap within this distance (BL) startles; farther ones only draw a look. */
  tapStartleReach: number;
  /** Fear a tap right beside the fish adds (less with distance). */
  tapFear: number;
  tapPressureHalfLife: number;
}

export const DEFAULT_MIND_TUNING: Readonly<MindTuning> = {
  fieldOfView: (300 * Math.PI) / 180,
  lateralRange: 4,
  lateralSpeedMin: 4,
  lateralSpeedMax: 12,
  lateralBlur: Math.PI / 4,
  moveSpeed: 0.3,
  stillTimeout: 3,
  lastKnownHalfLife: 20,
  calmSpeedTau: 1.5,
  startleSpeedMin: 5,
  startleSpeedMax: 18,
  startleReach: 6,
  roughSpeedMin: 5,
  roughSpeedMax: 15,
  startleThreshold: 0.5,
  flinchThreshold: 0.3,
  startleRefractory: 4,
  startleSensitivity: 1,

  fearHalfLife: 5,
  startleFear: 0.8,
  roughFear: 1,
  curiosityHalfLife: 15,
  curiosityRise: 1,
  curiosityFall: 0.3,
  curiosityGain: 1,
  noveltyDrain: 1 / 25,
  noveltyRecoveryTau: 120,
  noveltyReturnAfter: 10,

  energyDrain: 0.003,
  energyDrainPerSpeed: 0.006,
  energyDrainBurst: 0.05,
  energyRecoverHover: 0.01,
  energyRecoverRest: 0.03,

  temperature: 0.12,
  inertia: 1.25,
  switchMargin: 0.05,
  decisionInterval: 0.5,

  watchDistance: 1.5,

  hungerRate: 0.45 / (8 * 3600),
  pelletSatiety: 0.18,
  asleepNeedFactor: 0.5,
  airRate: 0.0026,
  airRatePerSpeed: 0.0008,
  airRateAsleep: 0.00058,
  restEveryMin: 600,
  restEveryMax: 1200,
  wakeHoldSec: 120,
  wakeFadeSec: 180,
  tapStartleReach: 3,
  tapFear: 0.3,
  tapPressureHalfLife: 20,
};
