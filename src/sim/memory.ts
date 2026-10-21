import { circularMinutes, DAY_SEC, minuteOfDay } from './daylight';
import type { TankBounds } from './locomotion';
import { clamp, lerp, smoothstep } from './math';
import type { Temperament } from './temperament';

/*
 * What the fish learns over days (ADR 0003): trust in its owner, habituation to repeated
 * stimuli, when and where food usually comes, and which parts of the tank it has seen lately.
 * Every value is a plain number the debug panel can show and a fast-forward test can replay.
 * Times of day come from the local clock input (ADR 0005); durations from dt.
 */

/** A day split into quarter hours; meals are remembered per slot. */
export const ROUTINE_SLOTS = 96;
export const SLOT_MIN = 1440 / ROUTINE_SLOTS;
/** The tank as seen through the front glass, in cells: left to right, bottom to top. */
export const PLACE_COLUMNS = 8;
export const PLACE_ROWS = 4;
export const PLACE_CELLS = PLACE_COLUMNS * PLACE_ROWS;

export type Stimulus = 'tap' | 'flick' | 'splash';
export const STIMULI: readonly Stimulus[] = ['tap', 'flick', 'splash'];

/** How strongly each kind of stimulus still gets through, from HABIT_FLOOR (used to it) to 1. */
export type Habituation = Record<Stimulus, number>;

export interface Memory {
  /** Attitude to the owner, -1 (shy) to 1 (tame); 0 is a fish that has just met them. */
  trust: number;
  /** Local day (days since 1970) that `gainedToday` counts for. */
  trustDay: number;
  /** Trust earned so far today, against the daily cap. */
  gainedToday: number;
  habituation: Habituation;
  /** A flick habituates once; the next one counts after the pointer has calmed down. */
  flickArmed: boolean;
  /** Meals per quarter-hour slot of the day, fading over days. */
  routine: number[];
  /** Good things (pellets landing, a gentle owner nearby) per cell, fading over days. */
  place: number[];
  /** How recently the fish has been in each cell, 0-1, fading over hours. */
  familiarity: number[];
  /** Local clock (s) when the owner last dropped food, and when the fish last ate. */
  lastFedClock: number;
  lastAteClock: number;
  /** Local clock (s) of the last scare (a startle or a flinch). */
  lastScareClock: number;
  /** Seconds before the fish begs again, after begging went unanswered. */
  begCooldownSec: number;
  /** Seconds left to greet an owner who came back after a long absence. */
  greetSec: number;
  /** How much a meal is expected right now, 0-1 (from the routine; refreshed each minute). */
  waiting: number;
  /** Minute of the day of the meal being waited for, or -1. */
  usualMinute: number;
  /** Minute `waiting` was worked out for; -1 forces a refresh. */
  expectedAt: number;
}

/** Stand-in for "never": finite, so state survives a JSON round trip. */
export const NEVER = -1e12;

export function createMemory(): Memory {
  return {
    trust: 0,
    trustDay: 0,
    gainedToday: 0,
    habituation: { tap: 1, flick: 1, splash: 1 },
    flickArmed: true,
    routine: new Array<number>(ROUTINE_SLOTS).fill(0),
    place: new Array<number>(PLACE_CELLS).fill(0),
    familiarity: new Array<number>(PLACE_CELLS).fill(0),
    lastFedClock: NEVER,
    lastAteClock: NEVER,
    lastScareClock: NEVER,
    begCooldownSec: 0,
    greetSec: 0,
    waiting: 0,
    usualMinute: -1,
    expectedAt: -1,
  };
}

/** Puts `memory` back to a fish that has just met its owner (the debug "forget" button). */
export function resetMemory(memory: Memory): void {
  const fresh = createMemory();
  Object.assign(memory, fresh);
}

// --- Trust ------------------------------------------------------------------------------------

/**
 * Trust a full day's gentle care can add at trust 0 (times 1 - trust above it): about 0.4 by
 * day 3, 0.7 by day 7, 0.9 by day 14.
 */
const DAILY_TRUST_GAIN = 0.17;
/** Bold fish warm up this much faster (and timid ones slower) at the ends of the seeded range. */
const BOLD_GAIN_SPREAD = 0.2;
/** Trust drifts back toward 0 with this half-life (s): about a month. */
const TRUST_HALF_LIFE = 30 * DAY_SEC;

export const TRUST = {
  /** Per pellet the owner gave and the fish ate: a pinch of three is half a good day. */
  feed: 0.03,
  /** Per second of gentle company (the fish watching a slow pointer close by). */
  company: 0.001,
  /** A full startle the owner caused: half a good day. */
  scare: 0.08,
  /** Per second of rough pointer motion close by, at full roughness. */
  rough: 0.004,
  /** Driven into hiding by a run of taps. */
  hide: 0.05,
} as const;

function dayOf(clockSec: number): number {
  return Math.floor(clockSec / DAY_SEC);
}

/** The most trust this fish can earn in a day before `1 - trust` scaling. */
export function dailyTrustCap(t: Readonly<Temperament>): number {
  return DAILY_TRUST_GAIN * (1 + BOLD_GAIN_SPREAD * clamp((t.boldness - 0.5) / 0.3, -1, 1));
}

/**
 * Something good from the owner. Each local day can only add so much, and the tamer the fish
 * already is, the less a day adds.
 */
export function gainTrust(
  memory: Memory,
  amount: number,
  clockSec: number,
  t: Readonly<Temperament>,
): void {
  const day = dayOf(clockSec);
  if (day !== memory.trustDay) {
    memory.trustDay = day;
    memory.gainedToday = 0;
  }
  const take = Math.min(amount, Math.max(dailyTrustCap(t) - memory.gainedToday, 0));
  if (take <= 0) return;
  memory.gainedToday += take;
  memory.trust = clamp(memory.trust + take * (1 - Math.max(memory.trust, 0)), -1, 1);
}

/** Something bad from the owner; never capped, but it flattens out as the fish nears -1. */
export function loseTrust(memory: Memory, amount: number): void {
  memory.trust = clamp(memory.trust - amount * (1 + Math.min(memory.trust, 0)), -1, 1);
}

/** The positive and negative parts of trust, 0-1 each. */
export function tameness(memory: Readonly<Memory>): number {
  return Math.max(memory.trust, 0);
}

export function shyness(memory: Readonly<Memory>): number {
  return Math.max(-memory.trust, 0);
}

/** Interpolates from the shy value (-1) through the stranger's (0) to the tame value (1). */
export function byTrust(
  memory: Readonly<Memory>,
  shy: number,
  stranger: number,
  tame: number,
): number {
  return memory.trust >= 0
    ? lerp(stranger, tame, memory.trust)
    : lerp(stranger, shy, -memory.trust);
}

// --- Habituation ------------------------------------------------------------------------------

/** Never quite ignored: a stimulus keeps at least this much of its effect. */
export const HABIT_FLOOR = 0.15;
/** Each full-strength occurrence closes this fraction of the way to the floor. */
const HABIT_STEP = 0.22;
/** Recovery toward 1 has this half-life (s): half back in 25 minutes, most of it in 2 hours. */
const HABIT_HALF_LIFE = 25 * 60;

/** The stimulus happened at `strength` (0-1): the fish gets a little more used to it. */
export function habituate(memory: Memory, kind: Stimulus, strength: number): void {
  const h = memory.habituation[kind];
  memory.habituation[kind] = h - HABIT_STEP * clamp(strength, 0, 1) * (h - HABIT_FLOOR);
}

// --- When food comes ---------------------------------------------------------------------------

/** Feeds within this long (s) of the previous one are the same meal. */
const MEAL_GAP_SEC = 20 * 60;
/** A habit never grows past this (smoothed), so an old one fades within about a week. */
const ROUTINE_CAP = 4.5;
const ROUTINE_HALF_LIFE = 6 * DAY_SEC;
/** Smoothing over neighbouring slots (half an hour either way). */
const ROUTINE_KERNEL = [0.6, 0.9, 1, 0.9, 0.6] as const;
/** About three meals at much the same time make a habit; two do not. */
const ROUTINE_THRESHOLD = 1.9;
/** The fish starts waiting this many minutes early and gives up this long after. */
const WAIT_BEFORE_MIN = 13;
const WAIT_AFTER_MIN = 30;

/**
 * The owner dropped food at `clockSec`. The first drop of a meal counts toward the routine,
 * split between the two nearest slot centres so the remembered time stays exact.
 */
export function recordFeeding(memory: Memory, clockSec: number): void {
  const newMeal = clockSec - memory.lastFedClock >= MEAL_GAP_SEC;
  memory.lastFedClock = clockSec;
  if (!newMeal) return;
  const u = minuteOfDay(clockSec) / SLOT_MIN - 0.5;
  const k0 = Math.floor(u);
  const frac = u - k0;
  const { routine } = memory;
  addToSlot(routine, k0, 1 - frac);
  addToSlot(routine, k0 + 1, frac);
  const peak = Math.max(routineAround(routine, k0), routineAround(routine, k0 + 1));
  if (peak > ROUTINE_CAP) {
    for (let k = k0 - 2; k <= k0 + 3; k++)
      routine[wrapSlot(k)] = (routine[wrapSlot(k)] ?? 0) * (ROUTINE_CAP / peak);
  }
  memory.expectedAt = -1;
}

function addToSlot(routine: number[], k: number, amount: number): void {
  const i = wrapSlot(k);
  routine[i] = (routine[i] ?? 0) + amount;
}

function wrapSlot(k: number): number {
  return ((k % ROUTINE_SLOTS) + ROUTINE_SLOTS) % ROUTINE_SLOTS;
}

/** The routine around slot `k`, smoothed over half an hour either way. */
export function routineAround(routine: readonly number[], k: number): number {
  let sum = 0;
  for (let j = 0; j < ROUTINE_KERNEL.length; j++) {
    sum += (ROUTINE_KERNEL[j] ?? 0) * (routine[wrapSlot(k + j - 2)] ?? 0);
  }
  return sum;
}

/** Weighted mean minute of the meals around slot `k`. */
function usualMinuteAround(routine: readonly number[], k: number): number {
  let weight = 0;
  let offset = 0;
  for (let j = -2; j <= 2; j++) {
    const w = routine[wrapSlot(k + j)] ?? 0;
    weight += w;
    offset += w * j * SLOT_MIN;
  }
  const centre = (k + 0.5) * SLOT_MIN;
  return (((centre + (weight > 0 ? offset / weight : 0)) % 1440) + 1440) % 1440;
}

/**
 * Works out whether a meal is due around `minute` (of the day): the strongest habit whose
 * usual time is between WAIT_BEFORE_MIN ahead and WAIT_AFTER_MIN behind.
 */
export function expectMeal(memory: Memory, minute: number): void {
  const { routine } = memory;
  memory.waiting = 0;
  memory.usualMinute = -1;
  for (let k = 0; k < ROUTINE_SLOTS; k++) {
    const s = routineAround(routine, k);
    if (s < ROUTINE_THRESHOLD) continue;
    // One peak per habit: the first slot of a plateau going up, the last going down.
    if (s < routineAround(routine, k - 1) || s <= routineAround(routine, k + 1)) continue;
    const usual = usualMinuteAround(routine, k);
    const ahead = circularMinutes(usual, minute);
    if (ahead > WAIT_BEFORE_MIN || ahead < -WAIT_AFTER_MIN) continue;
    const strength = smoothstep(ROUTINE_THRESHOLD, ROUTINE_THRESHOLD + 0.8, s);
    if (strength > memory.waiting) {
      memory.waiting = strength;
      memory.usualMinute = usual;
    }
  }
}

/** A meal given within this long (s) is the one the fish was waiting for. */
const FED_LATELY_SEC = 45 * 60;

/** A meal the routine says is due and the owner has not given yet, 0-1. */
export function mealDue(memory: Readonly<Memory>, clockSec: number): number {
  return clockSec - memory.lastFedClock < FED_LATELY_SEC ? 0 : memory.waiting;
}

/** The next time of day a meal is expected (from `minute`), or -1 when there is no habit. */
export function nextUsualMeal(
  memory: { readonly routine: readonly number[] },
  minute: number,
): number {
  const { routine } = memory;
  let best = -1;
  let soonest = Number.POSITIVE_INFINITY;
  for (let k = 0; k < ROUTINE_SLOTS; k++) {
    const s = routineAround(routine, k);
    if (s < ROUTINE_THRESHOLD) continue;
    if (s < routineAround(routine, k - 1) || s <= routineAround(routine, k + 1)) continue;
    const usual = usualMinuteAround(routine, k);
    const ahead = (((usual - minute) % 1440) + 1440) % 1440;
    if (ahead < soonest) {
      soonest = ahead;
      best = usual;
    }
  }
  return best;
}

// --- Where things happen ----------------------------------------------------------------------

const PLACE_CAP = 5;
const PLACE_HALF_LIFE = 2 * DAY_SEC;
/** Time constant (s) of getting to know a cell while in it, and the half-life of forgetting it. */
const FAMILIAR_TAU = 120;
const FAMILIAR_HALF_LIFE = 3 * 3600;

/** The front-view cell holding (x, y). */
export function cellAt(x: number, y: number, bounds: TankBounds): number {
  const col = clamp(Math.floor(((x / bounds.halfWidth + 1) / 2) * PLACE_COLUMNS), 0, 7);
  const row = clamp(Math.floor(((y / bounds.halfHeight + 1) / 2) * PLACE_ROWS), 0, 3);
  return row * PLACE_COLUMNS + col;
}

/** Centre of a cell on the front view (x, y); depth is not remembered. */
export function cellCentre(cell: number, bounds: TankBounds): { x: number; y: number } {
  const col = cell % PLACE_COLUMNS;
  const row = Math.floor(cell / PLACE_COLUMNS);
  return {
    x: ((col + 0.5) / PLACE_COLUMNS) * 2 * bounds.halfWidth - bounds.halfWidth,
    y: ((row + 0.5) / PLACE_ROWS) * 2 * bounds.halfHeight - bounds.halfHeight,
  };
}

/** Familiarity the most familiar cell must have before any other counts as new by comparison. */
const KNOWN_ENOUGH = 0.3;

/**
 * How new a cell is to the fish, 0-1, next to the part of the tank it knows best: a corner it
 * has not been to for hours, while it has been elsewhere. Right after a long absence (everything
 * faded alike) nothing stands out.
 */
export function noveltyOf(
  memory: { readonly familiarity: readonly number[] },
  cell: number,
): number {
  let known = 0;
  for (const f of memory.familiarity) if (f > known) known = f;
  if (known < KNOWN_ENOUGH) return 0;
  return 1 - Math.min((memory.familiarity[cell] ?? 0) / known, 1);
}

export function markPlace(memory: Memory, cell: number, amount: number): void {
  memory.place[cell] = Math.min((memory.place[cell] ?? 0) + amount, PLACE_CAP);
}

// --- Over time --------------------------------------------------------------------------------

function fade(values: number[], factor: number): void {
  for (let i = 0; i < values.length; i++) values[i] = (values[i] ?? 0) * factor;
}

/** Everything that fades or recovers with time, over `dtSec`. */
function passTime(memory: Memory, dtSec: number): void {
  memory.trust *= 0.5 ** (dtSec / TRUST_HALF_LIFE);
  const recover = 1 - 0.5 ** (dtSec / HABIT_HALF_LIFE);
  for (const kind of STIMULI) {
    memory.habituation[kind] += (1 - memory.habituation[kind]) * recover;
  }
  fade(memory.routine, 0.5 ** (dtSec / ROUTINE_HALF_LIFE));
  fade(memory.place, 0.5 ** (dtSec / PLACE_HALF_LIFE));
  fade(memory.familiarity, 0.5 ** (dtSec / FAMILIAR_HALF_LIFE));
  memory.begCooldownSec = Math.max(memory.begCooldownSec - dtSec, 0);
  memory.greetSec = Math.max(memory.greetSec - dtSec, 0);
}

/**
 * One step: memories fade, the fish gets to know the cell it is in (`cell`, or -1 while
 * asleep), and the meal it may be waiting for is worked out again each minute.
 */
export function stepMemory(memory: Memory, cell: number, clockSec: number, dtSec: number): void {
  passTime(memory, dtSec);
  if (cell >= 0) {
    const f = memory.familiarity[cell] ?? 0;
    memory.familiarity[cell] = f + (1 - f) * (1 - Math.exp(-dtSec / FAMILIAR_TAU));
  }
  const minute = Math.floor(minuteOfDay(clockSec));
  if (minute !== memory.expectedAt) {
    memory.expectedAt = minute;
    expectMeal(memory, minute);
  }
}

/** The wallpaper was paused or switched off for `gapSec`: everything fades by that much at once. */
export function catchUpMemory(memory: Memory, gapSec: number): void {
  if (!(gapSec > 0)) return;
  passTime(memory, gapSec);
  memory.flickArmed = true;
  memory.expectedAt = -1;
}
