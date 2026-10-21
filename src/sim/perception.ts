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

/** Updates what the fish senses of the pointer, from where its body is right now. */
export function stepPerception(
  p: Perception,
  input: Readonly<PointerStimulus>,
  body: Readonly<Kinematics>,
  tuning: FishTuning,
  mt: Readonly<MindTuning>,
  rng: Rng,
  dtSec: number,
): void {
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

  p.inView = p.present && p.angle <= mt.fieldOfView / 2;
  const near = p.hasPointer && p.distance < mt.lateralRange;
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
