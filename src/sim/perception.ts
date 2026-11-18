import { forwardOf, type Kinematics } from './locomotion';
import { clamp, smoothingFactor, smoothstep } from './math';
import type { Rng } from './rng';
import type { FishTuning, MindTuning } from './tuning';
import { copyVec3, setVec3, type Vec3, vec3 } from './vec3';

/** How the fish knows about the pointer this tick: by sight, by the lateral line, or not at all. */
export type PointerSense = 'seen' | 'felt' | 'none';

/** What reaches the senses each tick; the platform projects the pointer onto the front glass. */
export interface PointerStimulus {
  /** Pointer on the front glass in tank coordinates, or null when it left the page. */
  readonly pointer: Readonly<Vec3> | null;
  /** Path length (sim units) the pointer travelled since the previous tick. */
  readonly pointerTravel: number;
}

export interface Perception {
  hasPointer: boolean;
  pointer: Vec3;
  /** BL/s along the glass, from the path travelled since the previous tick. */
  pointerSpeed: number;
  /** The pointer's usual speed lately; what counts as sudden is a jump above it. */
  calmSpeed: number;
  /** Seconds since the pointer last moved. */
  stillSec: number;
  /** On the page and moved recently. A long-still pointer may belong to an owner who left. */
  present: boolean;
  /** Seconds since the pointer was last present. */
  absentSec: number;
  /** Present again this tick after a long absence. */
  returned: boolean;
  /** How long the pointer had been away when it last came back (s). */
  awaySec: number;
  /** Angle (rad) between the fish's forward and the pointer; distance (BL) to it. */
  angle: number;
  distance: number;
  inView: boolean;
  /** Lateral line response this tick, 0-1. */
  lateral: number;
  sense: PointerSense;
  /**
   * The pointer was noticed or lost this tick. Switching between sight and lateral line at the
   * edge of the blind spot does not count, or a turning fish would keep changing its mind.
   */
  senseChanged: boolean;
  /** Seconds since the pointer was last seen or felt. */
  unsensedSec: number;
  /** Alarm strength of this tick's pointer motion, 0-1, before the fish's own sensitivity. */
  stimulus: number;
  /**
   * How rough the pointer is right now, 0-1: fast motion close by, sudden or not. A stimulus
   * startles once; roughness keeps the fish afraid for as long as it lasts.
   */
  roughness: number;
  /** Where the fish believes the pointer is: exact when seen, roughly when felt. */
  source: Vec3;
  /** Error the lateral line makes for the current disturbance (rad about +y). */
  lateralBias: number;
  lastKnown: Vec3;
  /** 0 = nothing remembered; 1 = seen this tick. */
  lastKnownConfidence: number;
  /** The glass was tapped this tick, this far away (BL). */
  tapped: boolean;
  tapDistance: number;
  /** Nearest pellet the fish can see or feel (index into the food pool), or -1. */
  food: number;
  /** Distance (BL) from the mouth to that pellet. */
  foodDistance: number;
  /**
   * Something worth a glance (a pellet splashing in, a tap on the glass, a corner the fish has
   * not seen lately): where, for how many more seconds, and how interesting (0-1).
   */
  glance: Vec3;
  glanceSec: number;
  glanceStrength: number;
  /**
   * Pellets just landed within sight: where, for how many more seconds the fish means to go and
   * see, and how strongly it is drawn (0-1, softened by habituation but never to nothing).
   * `splashNews` stays set until the brain has reconsidered (it may be busy starting something
   * else when they land), so the news is never missed.
   */
  splash: Vec3;
  splashSec: number;
  splashPull: number;
  splashNews: boolean;
  /** Alarm of this tick's taps on the glass after habituation, 0-1 (the startle tiers use it). */
  tapAlarm: number;
}

/**
 * Stand-ins for "never" and "nowhere": finite, so the state survives a JSON round trip (tests
 * and snapshots compare it that way).
 */
const LONG_AGO = 1e9;
const FAR = 1e9;

export function createPerception(): Perception {
  return {
    hasPointer: false,
    pointer: vec3(),
    pointerSpeed: 0,
    calmSpeed: 0,
    stillSec: LONG_AGO,
    present: false,
    absentSec: LONG_AGO,
    returned: false,
    awaySec: 0,
    angle: Math.PI,
    distance: FAR,
    inView: false,
    lateral: 0,
    sense: 'none',
    senseChanged: false,
    unsensedSec: LONG_AGO,
    stimulus: 0,
    roughness: 0,
    source: vec3(),
    lateralBias: 0,
    lastKnown: vec3(),
    lastKnownConfidence: 0,
    tapped: false,
    tapDistance: FAR,
    food: -1,
    foodDistance: FAR,
    glance: vec3(),
    glanceSec: 0,
    glanceStrength: 0,
    splash: vec3(),
    splashSec: 0,
    splashPull: 0,
    splashNews: false,
    tapAlarm: 0,
  };
}

/** Below this the last known position is dropped altogether. */
const FORGET_BELOW = 0.05;
/** Confidence a felt (not seen) disturbance gives its estimated position. */
const FELT_CONFIDENCE = 0.5;
/** Lateral line responses weaker than this go unnoticed. */
const FELT_THRESHOLD = 0.05;

const forward = vec3();
const toPointer = vec3();

export function forgetLastKnown(perception: Perception): void {
  perception.lastKnownConfidence = 0;
}

/** The fish has been to see where the pellets landed; the splash is no longer news. */
export function forgetSplash(perception: Perception): void {
  perception.splashSec = 0;
  perception.splashNews = false;
}

/**
 * The sim did not run for `gapSec` (the wallpaper was paused): nobody was at the glass for that
 * long, so an owner who shows up afterwards has been away, however briefly the pointer was gone
 * in sim time.
 */
export function catchUpPerception(perception: Perception, gapSec: number): void {
  forgetLastKnown(perception);
  forgetSplash(perception);
  perception.present = false;
  perception.stillSec = Math.min(perception.stillSec + gapSec, LONG_AGO);
  perception.absentSec = Math.min(perception.absentSec + gapSec, LONG_AGO);
}

/**
 * Updates what the fish senses of the pointer, from where its body is right now. A sleeping
 * fish keeps track of the pointer's speed (so waking does not read old motion as a flick) but
 * notices nothing.
 */
export function stepPerception(
  p: Perception,
  input: Readonly<PointerStimulus>,
  body: Readonly<Kinematics>,
  tuning: FishTuning,
  mt: Readonly<MindTuning>,
  rng: Rng,
  dtSec: number,
  asleep = false,
): void {
  p.tapped = false;
  p.tapDistance = FAR;
  p.tapAlarm = 0;
  p.glanceSec = Math.max(p.glanceSec - dtSec, 0);
  p.splashSec = Math.max(p.splashSec - dtSec, 0);
  if (p.splashSec <= 0) p.splashNews = false;
  const bl = tuning.bodyLength;
  p.hasPointer = input.pointer !== null;
  if (input.pointer) copyVec3(p.pointer, input.pointer);
  const speed = p.hasPointer ? Math.max(input.pointerTravel, 0) / dtSec / bl : 0;
  p.pointerSpeed = speed;
  const sudden = Math.max(speed - p.calmSpeed, 0);
  p.calmSpeed += (speed - p.calmSpeed) * smoothingFactor(1 / mt.calmSpeedTau, dtSec);

  p.stillSec = speed > mt.moveSpeed ? 0 : p.stillSec + dtSec;
  const wasPresent = p.present;
  p.present = p.hasPointer && p.stillSec < mt.stillTimeout;
  p.returned = p.present && !wasPresent && p.absentSec >= mt.noveltyReturnAfter;
  if (p.present && !wasPresent) p.awaySec = p.absentSec;
  p.absentSec = p.present ? 0 : p.absentSec + dtSec;

  const distanceBefore = p.distance;
  if (p.hasPointer) {
    setVec3(
      toPointer,
      p.pointer.x - body.position.x,
      p.pointer.y - body.position.y,
      p.pointer.z - body.position.z,
    );
    const length = Math.hypot(toPointer.x, toPointer.y, toPointer.z);
    forwardOf(body.yaw, body.pitch, forward);
    const dot =
      length > 1e-9
        ? (toPointer.x * forward.x + toPointer.y * forward.y + toPointer.z * forward.z) / length
        : 1;
    p.angle = Math.acos(clamp(dot, -1, 1));
    p.distance = length / bl;
  } else {
    p.angle = Math.PI;
    p.distance = FAR;
  }

  p.inView = !asleep && p.present && p.angle <= mt.fieldOfView / 2;
  const near = !asleep && p.hasPointer && p.distance < mt.lateralRange;
  const falloff = near ? 1 - (p.distance / mt.lateralRange) ** 2 : 0;
  p.lateral = smoothstep(mt.lateralSpeedMin, mt.lateralSpeedMax, speed) * falloff;

  const previous = p.sense;
  p.sense = p.inView ? 'seen' : p.lateral > FELT_THRESHOLD ? 'felt' : 'none';
  p.senseChanged = (p.sense === 'none') !== (previous === 'none');
  if (p.sense === 'felt' && previous !== 'felt') {
    p.lateralBias = (rng() * 2 - 1) * mt.lateralBlur;
  }
  p.unsensedSec = p.sense === 'none' ? p.unsensedSec + dtSec : 0;

  if (p.sense === 'seen') {
    copyVec3(p.source, p.pointer);
  } else if (p.sense === 'felt') {
    // The lateral line knows roughly which way the water moved, not exactly.
    const c = Math.cos(p.lateralBias);
    const s = Math.sin(p.lateralBias);
    setVec3(
      p.source,
      body.position.x + toPointer.x * c + toPointer.z * s,
      p.pointer.y,
      body.position.z - toPointer.x * s + toPointer.z * c,
    );
  }

  // Sight is alarmed by something coming at the fish, not by a pointer sweeping past it (the
  // owner heading for another window). The lateral line only speaks for what the eyes miss.
  const closing =
    p.hasPointer && distanceBefore < FAR ? Math.max(distanceBefore - p.distance, 0) / dtSec : 0;
  const seenAlarm = p.inView
    ? smoothstep(mt.startleSpeedMin, mt.startleSpeedMax, Math.min(closing, sudden)) *
      smoothstep(mt.startleReach, mt.startleReach * 0.33, p.distance)
    : 0;
  const feltAlarm = p.inView
    ? 0
    : smoothstep(mt.lateralSpeedMin, mt.lateralSpeedMax, sudden) * falloff;
  p.stimulus = Math.max(seenAlarm, feltAlarm);
  const nearby = p.inView
    ? smoothstep(mt.startleReach, mt.startleReach * 0.33, p.distance)
    : p.sense === 'felt'
      ? falloff
      : 0;
  p.roughness = smoothstep(mt.roughSpeedMin, mt.roughSpeedMax, speed) * nearby;

  if (p.sense === 'seen') {
    copyVec3(p.lastKnown, p.pointer);
    p.lastKnownConfidence = 1;
  } else if (p.sense === 'felt') {
    copyVec3(p.lastKnown, p.source);
    p.lastKnownConfidence = Math.max(p.lastKnownConfidence, FELT_CONFIDENCE);
  } else if (p.lastKnownConfidence > 0) {
    p.lastKnownConfidence *= 0.5 ** (dtSec / mt.lastKnownHalfLife);
    if (p.lastKnownConfidence < FORGET_BELOW) p.lastKnownConfidence = 0;
  }
}

/** How alarming a tap at `distance` (BL) is before habituation: fully within the reach. */
export function tapAlarmAt(distance: number, mt: Readonly<MindTuning>): number {
  return 1 - smoothstep(mt.tapStartleReach - 0.5, mt.tapStartleReach + 0.5, distance);
}

/**
 * A tap on the glass at `point`: close by it is alarming (this tick's stimulus, which may
 * startle), scaled by how used to taps the fish is (`sensitivity`); farther off it only tells
 * the fish roughly where something happened, like the lateral line would. Either way the fish
 * turns to look. Taps are heard asleep or awake; the caller decides what waking means. Returns
 * the alarm before habituation.
 */
export function noticeTap(
  p: Perception,
  point: Readonly<Vec3>,
  body: Readonly<Kinematics>,
  tuning: FishTuning,
  mt: Readonly<MindTuning>,
  sensitivity = 1,
): number {
  const bl = tuning.bodyLength;
  const distance =
    Math.hypot(point.x - body.position.x, point.y - body.position.y, point.z - body.position.z) /
    bl;
  p.tapped = true;
  p.tapDistance = Math.min(p.tapDistance, distance);
  const raw = tapAlarmAt(distance, mt);
  const alarm = raw * sensitivity;
  p.tapAlarm = Math.max(p.tapAlarm, alarm);
  p.stimulus = Math.max(p.stimulus, alarm);
  copyVec3(p.source, point);
  copyVec3(p.lastKnown, point);
  p.lastKnownConfidence = Math.max(p.lastKnownConfidence, FELT_CONFIDENCE);
  noticeGlance(p, point, 1);
  return raw;
}

/** Something at `point` is worth a glance for a couple of seconds, at `strength` (0-1). */
export function noticeGlance(p: Perception, point: Readonly<Vec3>, strength: number): void {
  if (p.glanceSec > 0 && strength < p.glanceStrength) return;
  copyVec3(p.glance, point);
  p.glanceSec = GLANCE_SEC;
  p.glanceStrength = strength;
}

const GLANCE_SEC = 2;
/** Pellets are small: seen within this distance (BL), felt (the lateral line) much closer. */
const FOOD_SIGHT = 8;
/** How long (s) pellets landing stay worth going to see, if nothing else comes first. */
const SPLASH_SEC = 12;
/**
 * However used to feeding time the fish gets, pellets landing still draw it this much (0-1):
 * habituation softens the reaction, never to nothing.
 */
const SPLASH_PULL_FLOOR = 0.8;

/**
 * Pellets splashed in at `point`. Within sight (any direction: the plop carries) the fish means
 * to go and see, drawn by `interest` (the splash habituation). Returns false when too far off.
 */
export function noticeSplash(
  p: Perception,
  point: Readonly<Vec3>,
  body: Readonly<Kinematics>,
  tuning: FishTuning,
  interest: number,
): boolean {
  const distance =
    Math.hypot(point.x - body.position.x, point.y - body.position.y, point.z - body.position.z) /
    tuning.bodyLength;
  if (distance >= FOOD_SIGHT) return false;
  copyVec3(p.splash, point);
  p.splashSec = SPLASH_SEC;
  p.splashPull = SPLASH_PULL_FLOOR + (1 - SPLASH_PULL_FLOOR) * clamp(interest, 0, 1);
  p.splashNews = true;
  return true;
}
const FOOD_FEEL = 1.5;
/** The mouth is this far (BL) ahead of the body centre. */
export const MOUTH_AHEAD = 0.45;

export interface PelletView {
  readonly stage: string;
  readonly position: Readonly<Vec3>;
}

const mouth = vec3();

/** Picks the nearest pellet in sight (or right by the mouth); none while asleep. */
export function senseFood(
  p: Perception,
  pellets: readonly PelletView[],
  body: Readonly<Kinematics>,
  tuning: FishTuning,
  mt: Readonly<MindTuning>,
  asleep: boolean,
): void {
  p.food = -1;
  p.foodDistance = FAR;
  if (asleep) return;
  const bl = tuning.bodyLength;
  forwardOf(body.yaw, body.pitch, forward);
  setVec3(
    mouth,
    body.position.x + forward.x * MOUTH_AHEAD * bl,
    body.position.y + forward.y * MOUTH_AHEAD * bl,
    body.position.z + forward.z * MOUTH_AHEAD * bl,
  );
  for (let i = 0; i < pellets.length; i++) {
    const pellet = pellets[i];
    if (!pellet || pellet.stage === 'free' || pellet.stage === 'falling') continue;
    const dx = pellet.position.x - mouth.x;
    const dy = pellet.position.y - mouth.y;
    const dz = pellet.position.z - mouth.z;
    const length = Math.hypot(dx, dy, dz);
    const distance = length / bl;
    const dot = length > 1e-9 ? (dx * forward.x + dy * forward.y + dz * forward.z) / length : 1;
    const seen = distance < FOOD_SIGHT && Math.acos(clamp(dot, -1, 1)) <= mt.fieldOfView / 2;
    if ((seen || distance < FOOD_FEEL) && distance < p.foodDistance) {
      p.food = i;
      p.foodDistance = distance;
    }
  }
}
