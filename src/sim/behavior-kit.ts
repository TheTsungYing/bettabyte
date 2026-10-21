import type { NoiseFunction2D } from 'simplex-noise';
import type { Circadian } from './daylight';
import type { Decor } from './decor';
import type { EventSink } from './events';
import type { FoodState } from './food';
import type { GaitRequest, GaitState } from './gait';
import type { Kinematics, TankBounds } from './locomotion';
import { clamp } from './math';
import type { Memory } from './memory';
import type { Mind } from './mind';
import type { Nest } from './nest';
import type { Perception } from './perception';
import type { Rng } from './rng';
import { headingOf } from './steering';
import type { Temperament } from './temperament';
import type { FishTuning, MindTuning } from './tuning';
import { copyVec3, normalizeVec3, setVec3, type Vec3, vec3 } from './vec3';

/**
 * One thing the fish keeps doing for a while. All but `startle` compete on score; a startle is
 * a reflex that cuts in whenever a stimulus is strong enough.
 */
export type BehaviorName =
  | 'explore'
  | 'hover'
  | 'look'
  | 'dash'
  | 'rest'
  | 'watch'
  | 'investigate'
  | 'wary'
  | 'surface'
  | 'eat'
  | 'forage'
  | 'sleep'
  | 'hide'
  | 'beg'
  | 'nest'
  | 'startle';

export type ScoredBehavior = Exclude<BehaviorName, 'startle'>;

export interface BehaviorState {
  name: BehaviorName;
  elapsed: number;
  /** Give up after this many seconds. */
  timeout: number;
  /** Destination, anchor, a point to face, or the source of a threat. */
  target: Vec3;
  /** Cruise speed for explore and similar, BL/s. */
  speed: number;
  /** Heading to hold while hovering or looking; the escape heading of a startle. */
  yaw: number;
  pitch: number;
  /**
   * How briskly this behavior turns (scales turn rate and angular acceleration); above 1 only
   * for a startle.
   */
  vigor: number;
  /** Sub-step of a multi-step behavior (startle, investigate, the habits). */
  stage: number;
  /** `elapsed` when the current stage began. */
  stageStart: number;
  /** watch: distance (BL) the fish is comfortable keeping from the pointer right now. */
  standoff: number;
  /** dash, startle: the burst has been requested. */
  launched: boolean;
  /** Finished; the brain picks the next behavior. */
  done: boolean;
  /** rest, sleep: the perch (index into the decor's perches; -1 = hover low). eat: the pellet. */
  spot: number;
  /** rest: seconds to lie there once settled. startle: tail beats of the burst. */
  hold: number;
  /** forage: this leg ends with a peck at the sand. */
  peck: boolean;
  /** explore: heading for a corner the fish has not seen lately; it looks round on arrival. */
  curious: boolean;
  /** nest: when (elapsed) the next spit of bubbles comes. */
  nextAt: number;
  /** beg: which way (+1 or -1) the fish turns its side to the owner. */
  side: number;
}

export interface BehaviorContext {
  readonly rng: Rng;
  readonly noise: NoiseFunction2D;
  readonly timeSec: number;
  readonly bounds: TankBounds;
  readonly tuning: FishTuning;
  readonly mindTuning: Readonly<MindTuning>;
  readonly temperament: Readonly<Temperament>;
  readonly body: Readonly<Kinematics>;
  readonly gait: Readonly<GaitState>;
  /** Mutable: investigating clears the last known position. */
  readonly perception: Perception;
  /** Mutable: eating, gulping air and resting change needs. */
  readonly mind: Mind;
  readonly decor: Decor;
  /** Mutable: eating removes pellets. */
  readonly food: FoodState;
  readonly circadian: Readonly<Circadian>;
  readonly events: EventSink;
  /** Mutable: begging and nest building leave their mark (cooldowns, the last scare). */
  readonly memory: Memory;
  /** Mutable: nest building grows it. */
  readonly nest: Nest;
  /** Local wall-clock time (s); learning keeps times of day and dates. */
  readonly clockSec: number;
  /** Daylight level, 0 = moonlight, 1 = full day. */
  readonly light: number;
}

export interface BehaviorOutput {
  desiredYaw: number;
  desiredPitch: number;
  vigor: number;
  /** Pectoral backing, 0-1. */
  reverse: number;
  request: GaitRequest;
  /** Pitch ceiling (rad) for this tick. */
  pitchLimit: number;
  /** How close (BL) the body centre may come to the surface and the floor. */
  skinTop: number;
  skinBottom: number;
  /** Settled on a perch: the body eases toward `anchor` at this rate (per second); 0 = free. */
  anchorPull: number;
  anchor: Vec3;
  /** Lying-still posture wanted, 0-1: fins relaxed, body tilted (1 = asleep). */
  slump: number;
}

export function createBehaviorOutput(): BehaviorOutput {
  return {
    desiredYaw: 0,
    desiredPitch: 0,
    vigor: 1,
    reverse: 0,
    request: { speed: 0, burst: false, burstBeats: 0, calm: 0, excite: 0 },
    pitchLimit: 0,
    skinTop: 0,
    skinBottom: 0,
    anchorPull: 0,
    anchor: vec3(),
    slump: 0,
  };
}

export function createBehavior(position: Readonly<Vec3>, yaw: number): BehaviorState {
  return {
    name: 'hover',
    elapsed: 0,
    timeout: 1.5,
    target: copyVec3(vec3(), position),
    speed: 0,
    yaw,
    pitch: 0,
    vigor: 1,
    stage: 0,
    stageStart: 0,
    standoff: 0,
    launched: false,
    done: false,
    spot: -1,
    hold: 0,
    peck: false,
    curious: false,
    nextAt: 0,
    side: 1,
  };
}

/**
 * What a behavior asks of steering this tick. Reset before each step; the behavior fills in
 * what it wants and the shared code below turns it into a locomotion command.
 */
export interface Drive {
  readonly heading: { yaw: number; pitch: number };
  wantSpeed: number;
  moving: boolean;
  reverse: number;
  /** Turn first, then climb or dive (most behaviors); off when tracking something. */
  turnFirst: boolean;
  /** Steering exceptions (surface, floor, the decor being settled against). */
  options: {
    openTop: boolean;
    openBottom: boolean;
    ignore: number;
    decor: Decor | undefined;
    reach: Vec3 | undefined;
  };
  pitchLimit: number;
  skinTop: number;
  skinBottom: number;
  anchorPull: number;
  readonly anchor: Vec3;
  slump: number;
  /** Worked up, 0-1: a begging fish beats its tail fast on the spot. */
  excite: number;
}

export function createDrive(): Drive {
  return {
    heading: { yaw: 0, pitch: 0 },
    wantSpeed: 0,
    moving: false,
    reverse: 0,
    turnFirst: true,
    options: { openTop: false, openBottom: false, ignore: -1, decor: undefined, reach: undefined },
    pitchLimit: 0,
    skinTop: 0,
    skinBottom: 0,
    anchorPull: 0,
    anchor: vec3(),
    slump: 0,
    excite: 0,
  };
}

export function resetDrive(drive: Drive, ctx: BehaviorContext): void {
  drive.heading.yaw = ctx.body.yaw;
  drive.heading.pitch = 0;
  drive.wantSpeed = 0;
  drive.moving = false;
  drive.reverse = 0;
  drive.turnFirst = true;
  drive.options.openTop = false;
  drive.options.openBottom = false;
  drive.options.ignore = -1;
  drive.options.decor = ctx.decor;
  drive.options.reach = undefined;
  drive.pitchLimit = ctx.tuning.maxPitch;
  drive.skinTop = ctx.tuning.skin;
  drive.skinBottom = ctx.tuning.skin;
  drive.anchorPull = 0;
  drive.slump = 0;
  drive.excite = 0;
}

export function nextStage(state: BehaviorState): void {
  state.stage += 1;
  state.stageStart = state.elapsed;
}

/** Unit direction of the last `headFor` call. */
export const desired = vec3();

/** Sets `heading` toward `point` and returns the distance to it in BL. */
export function headFor(
  heading: { yaw: number; pitch: number },
  point: Readonly<Vec3>,
  body: Readonly<Kinematics>,
  bl: number,
): number {
  setVec3(desired, point.x - body.position.x, point.y - body.position.y, point.z - body.position.z);
  const distance = normalizeVec3(desired) / bl;
  headingOf(desired, body.yaw, heading);
  return distance;
}

/** Yaw that points from the fish's position at `point`, or `fallback` when directly above/below. */
export function yawToward(
  point: Readonly<Vec3>,
  body: Readonly<Kinematics>,
  fallback: number,
): number {
  const dx = point.x - body.position.x;
  const dz = point.z - body.position.z;
  return Math.hypot(dx, dz) > 1e-6 ? Math.atan2(-dz, dx) : fallback;
}

/**
 * Bettas rarely swim steeply. Behaviors that follow the pointer keep the nose within this
 * (rad, about 10 degrees) and pick spots they can reach at that slope.
 */
export const ATTEND_PITCH = 0.18;

/** Lowers or raises `spot` (in place) so it is reachable from `from` within ATTEND_PITCH. */
export function limitClimb(spot: Vec3, from: Readonly<Vec3>): void {
  const climb = Math.hypot(spot.x - from.x, spot.z - from.z) * Math.tan(ATTEND_PITCH);
  spot.y = clamp(spot.y, from.y - climb, from.y + climb);
}
