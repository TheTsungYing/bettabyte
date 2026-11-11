import { createNoise2D, type NoiseFunction2D } from 'simplex-noise';
import {
  createDaylight,
  type Daylight,
  DEFAULT_LIGHT_SCHEDULE,
  type LightSchedule,
  stepDaylight,
} from './daylight';
import { createDecor, type Decor, pushOutOfObstacles } from './decor';
import { createEventLog, type EventLog } from './events';
import { createFish, type Fish, stepFish } from './fish';
import { clearFood, createFood, dropFood, type FoodState, type FoodWorld, stepFood } from './food';
import type { Solids, TankBounds } from './locomotion';
import { clamp } from './math';
import { catchUpMemory, cellAt, markPlace, recordFeeding, resetMemory } from './memory';
import { catchUpMind } from './mind';
import { createNest, type Nest, resetNest, stepNest } from './nest';
import { catchUpPerception, type PointerStimulus } from './perception';
import { createRng, type Rng } from './rng';
import { type Temperament, temperamentFromSeed } from './temperament';
import {
  DEFAULT_FISH_TUNING,
  DEFAULT_MIND_TUNING,
  type FishTuning,
  type MindTuning,
} from './tuning';
import { copyVec3, setVec3, type Vec3, vec3 } from './vec3';

export type { TankBounds } from './locomotion';
export type { Vec3 } from './vec3';

/**
 * Everything from outside the sim for one step. The platform projects the pointer onto the
 * front glass (tank coordinates) and measures how far it travelled since the previous step.
 *
 * The time of day is an input too: the sim never reads the system clock. Without `clockSec`
 * the sim's clock simply advances by dt, which is how tests fast-forward a day.
 */
export interface SimInput extends PointerStimulus {
  /** Local wall-clock time: seconds since 1970 shifted by the time zone, so mod 86400 is the time of day. */
  readonly clockSec?: number;
  /** The time zone, minutes east of UTC (+480 in Taiwan); the sun mode estimates longitude from it. */
  readonly utcOffsetMin?: number;
  /**
   * Single clicks this step, projected onto the front-glass plane. Above the water (in the
   * strip of air at the top of the screen) a click feeds; below, it taps the glass.
   */
  readonly clicks?: readonly Readonly<Vec3>[];
  /** Presses of the Feed button in the wallpaper's settings. */
  readonly feedPresses?: number;
}

/** What the latest click turned out to be (debug panel). */
export type ClickKind = 'none' | 'feed' | 'tap';

export interface World {
  readonly seed: number;
  readonly bounds: TankBounds;
  readonly tuning: FishTuning;
  /** Mutable so the debug panel can tune it live; an input like the pointer. */
  readonly mindTuning: MindTuning;
  readonly temperament: Temperament;
  /** Mutable so the wallpaper's settings can change it while running. */
  readonly schedule: LightSchedule;
  readonly rng: Rng;
  readonly noise: NoiseFunction2D;
  readonly decor: Decor;
  readonly food: FoodState;
  readonly daylight: Daylight;
  readonly events: EventLog;
  readonly solids: Solids;
  /** Where pellets float, sink and settle. */
  readonly foodPlace: FoodWorld;
  readonly nest: Nest;
  tick: number;
  timeSec: number;
  /** Length of the latest step; renderers need it to interpolate with velocities. */
  dtSec: number;
  /** Local wall-clock time (see SimInput.clockSec). */
  clockSec: number;
  utcOffsetMin: number;
  /** Length of the last gap the sim caught up on (s), e.g. after a long pause. */
  lastGapSec: number;
  lastClick: ClickKind;
  fish: Fish;
}

type DeepReadonly<T> = { readonly [K in keyof T]: DeepReadonly<T[K]> };

/** Read-only view handed to renderers and debug tools. */
export interface WorldView {
  readonly tick: number;
  readonly timeSec: number;
  readonly dtSec: number;
  readonly clockSec: number;
  readonly bounds: TankBounds;
  readonly tuning: FishTuning;
  readonly mindTuning: Readonly<MindTuning>;
  readonly temperament: Readonly<Temperament>;
  readonly schedule: Readonly<LightSchedule>;
  readonly decor: Decor;
  readonly food: DeepReadonly<FoodState>;
  readonly daylight: DeepReadonly<Daylight>;
  readonly nest: Readonly<Nest>;
  readonly events: Pick<EventLog, 'events' | 'latest'>;
  readonly lastGapSec: number;
  readonly lastClick: ClickKind;
  readonly fish: DeepReadonly<Fish>;
}

export const DEFAULT_TANK_BOUNDS: TankBounds = { halfWidth: 1.6, halfHeight: 0.9, halfDepth: 0.6 };

/** 2026-10-21 10:00 local: a mid-morning default for tests and anything without a clock. */
export const DEFAULT_CLOCK_SEC = Date.UTC(2026, 9, 21, 10) / 1000;
export const DEFAULT_UTC_OFFSET_MIN = 480;

export interface WorldOptions {
  readonly bounds?: TankBounds;
  readonly tuning?: FishTuning;
  readonly clockSec?: number;
  readonly utcOffsetMin?: number;
  readonly schedule?: Partial<LightSchedule>;
  /** Inborn personality; by default derived from the seed. */
  readonly temperament?: Readonly<Temperament>;
}

/** A jump in the clock bigger than this (s) is a gap to catch up on, not a step. */
const CATCH_UP_AFTER_SEC = 60;
/** Clicks this close (BL) below the water line still count as feeding. */
const FEED_TOLERANCE = 0.15;
/** Pellets land this far in from the front glass (fraction of the half depth). */
const FEED_DEPTH = 0.4;
const MAX_TAPS = 4;

export function createWorld(seed: number, options: WorldOptions = {}): World {
  const bounds = options.bounds ?? DEFAULT_TANK_BOUNDS;
  const tuning = options.tuning ?? DEFAULT_FISH_TUNING;
  const rng = createRng(seed);
  const noise = createNoise2D(rng);
  const mindTuning = { ...DEFAULT_MIND_TUNING };
  const temperament = { ...(options.temperament ?? temperamentFromSeed(seed)) };
  const schedule = { ...DEFAULT_LIGHT_SCHEDULE, ...options.schedule };
  const decor = createDecor(bounds, tuning);
  const fish = createFish({ rng, bounds, tuning });
  const clockSec = options.clockSec ?? DEFAULT_CLOCK_SEC;
  const utcOffsetMin = options.utcOffsetMin ?? DEFAULT_UTC_OFFSET_MIN;
  const daylight = createDaylight();
  stepDaylight(daylight, schedule, clockSec, utcOffsetMin, 0, true);
  // Moving into a tank is unsettling: no nest for the first hour (a saved memory replaces this).
  fish.memory.lastScareClock = clockSec;
  return {
    seed,
    bounds,
    tuning,
    mindTuning,
    temperament,
    schedule,
    rng,
    noise,
    decor,
    food: createFood(),
    daylight,
    events: createEventLog(),
    solids: { pushOut: (p, v) => pushOutOfObstacles(decor, p, v) },
    foodPlace: {
      surfaceY: decor.surfaceY,
      bottomY: -bounds.halfHeight - 0.03,
      halfWidth: bounds.halfWidth - 0.05,
      halfDepth: bounds.halfDepth - 0.05,
    },
    nest: createNest(decor, bounds, tuning),
    tick: 0,
    timeSec: 0,
    dtSec: 0,
    clockSec,
    utcOffsetMin,
    lastGapSec: 0,
    lastClick: 'none',
    fish,
  };
}

const taps: Vec3[] = Array.from({ length: MAX_TAPS }, () => vec3());
const splashAt = vec3();
const fishInput = {
  pointer: null as Readonly<Vec3> | null,
  pointerTravel: 0,
  taps,
  tapCount: 0,
  splash: null as Readonly<Vec3> | null,
};

/** Pellets landing are a good thing in that part of the tank (see GLOSSARY: place memory). */
const FEED_PLACE = 1;

/**
 * Drops a pinch of pellets at (x, z); returns whether any fit. The fish remembers when it was
 * fed, and where too when the owner chose the spot (`remember`).
 */
function feed(world: World, x: number, z: number, place: FoodWorld, remember: boolean): boolean {
  const dropped = dropFood(world.food, x, z, place, world.rng);
  if (dropped === 0) return false;
  world.events.emit('splash', x, world.decor.surfaceY, z);
  fishInput.splash = setVec3(splashAt, x, world.decor.surfaceY, z);
  const memory = world.fish.memory;
  recordFeeding(memory, world.clockSec);
  if (remember) markPlace(memory, cellAt(x, world.decor.surfaceY, world.bounds), FEED_PLACE);
  return true;
}

/**
 * The wallpaper was paused or switched off (or the clock moved) for `gapSec`: needs and memories
 * move on by that much, the nest shrinks, and whatever was happening in the moment is over.
 */
export function catchUp(world: World, gapSec: number): void {
  const { fish } = world;
  catchUpMind(fish.mind, gapSec, world.mindTuning, world.temperament);
  catchUpMemory(fish.memory, gapSec);
  stepNest(world.nest, gapSec);
  catchUpPerception(fish.perception, gapSec);
  clearFood(world.food);
  world.lastGapSec = gapSec;
}

/** Back to a fish that has just met its owner: no trust, habits or nest. Its nature stays. */
export function forgetEverything(world: World): void {
  resetMemory(world.fish.memory);
  resetNest(world.nest);
}

export function stepWorld(world: World, dtSec: number, input: SimInput): void {
  if (!(dtSec > 0) || !Number.isFinite(dtSec)) return;
  world.tick += 1;
  world.timeSec += dtSec;
  world.dtSec = dtSec;
  world.events.setTime(world.timeSec);

  const expected = world.clockSec + dtSec;
  const clock = input.clockSec;
  world.clockSec = clock !== undefined && Number.isFinite(clock) ? clock : expected;
  if (input.utcOffsetMin !== undefined) world.utcOffsetMin = input.utcOffsetMin;
  const gap = world.clockSec - expected;
  const jumped = Math.abs(gap) > CATCH_UP_AFTER_SEC;
  if (jumped) catchUp(world, Math.max(gap, 0));
  stepDaylight(world.daylight, world.schedule, world.clockSec, world.utcOffsetMin, dtSec, jumped);

  const place = world.foodPlace;
  const bl = world.tuning.bodyLength;
  fishInput.tapCount = 0;
  fishInput.splash = null;
  for (const click of input.clicks ?? []) {
    if (click.y >= world.decor.surfaceY - FEED_TOLERANCE * bl) {
      feed(world, click.x, world.bounds.halfDepth * FEED_DEPTH, place, true);
      world.lastClick = 'feed';
    } else {
      if (fishInput.tapCount < MAX_TAPS) copyVec3(taps[fishInput.tapCount++] as Vec3, click);
      world.events.emit('tap', click.x, click.y, click.z);
      world.lastClick = 'tap';
    }
  }
  for (let i = 0; i < (input.feedPresses ?? 0); i++) {
    // The settings button drops food on the fish's side of the tank, where it will notice.
    const near = world.fish.body.position.x + (world.rng() * 2 - 1) * 2 * bl;
    feed(
      world,
      clamp(near, -place.halfWidth, place.halfWidth),
      world.bounds.halfDepth * 0.3,
      place,
      false,
    );
  }

  stepFood(world.food, place, world.noise, world.timeSec, dtSec);
  stepNest(world.nest, dtSec);
  fishInput.pointer = input.pointer;
  fishInput.pointerTravel = input.pointerTravel;
  stepFish(world.fish, world, fishInput, dtSec);
}
