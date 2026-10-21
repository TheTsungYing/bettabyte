import { clamp } from './math';
import {
  HABIT_FLOOR,
  type Habituation,
  NEVER,
  PLACE_CELLS,
  ROUTINE_SLOTS,
  STIMULI,
} from './memory';
import { catchUp, type World } from './world';

/*
 * The part of the world that outlives a restart (ADR 0006): what the fish has learned, how
 * hungry it is and its bubble nest. Plain JSON with a version number; reading never trusts the
 * data and falls back to a fresh value field by field. The platform stores the string; the sim
 * only converts it.
 */

export const MEMORY_VERSION = 1;

export interface SavedMemory {
  v: number;
  /** Local clock (s) when this was written; time since then is caught up on when read. */
  clock: number;
  trust: number;
  trustDay: number;
  gainedToday: number;
  habituation: Habituation;
  routine: number[];
  place: number[];
  familiarity: number[];
  lastFedClock: number;
  lastAteClock: number;
  lastScareClock: number;
  begCooldownSec: number;
  hunger: number;
  nest: { size: number; tendedClock: number };
}

/** Four decimals are plenty and keep the stored text short. */
function round(value: number): number {
  return Math.round(value * 1e4) / 1e4;
}

export function snapshotMemory(world: Readonly<World>): SavedMemory {
  const m = world.fish.memory;
  return {
    v: MEMORY_VERSION,
    clock: Math.round(world.clockSec),
    trust: round(m.trust),
    trustDay: m.trustDay,
    gainedToday: round(m.gainedToday),
    habituation: {
      tap: round(m.habituation.tap),
      flick: round(m.habituation.flick),
      splash: round(m.habituation.splash),
    },
    routine: m.routine.map(round),
    place: m.place.map(round),
    familiarity: m.familiarity.map(round),
    lastFedClock: Math.round(m.lastFedClock),
    lastAteClock: Math.round(m.lastAteClock),
    lastScareClock: Math.round(m.lastScareClock),
    begCooldownSec: Math.round(m.begCooldownSec),
    hunger: round(world.fish.mind.hunger),
    nest: { size: round(world.nest.size), tendedClock: Math.round(world.nest.tendedClock) },
  };
}

type Fields = Record<string, unknown>;

function isObject(value: unknown): value is Fields {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function num(value: unknown, min: number, max: number, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? clamp(value, min, max) : fallback;
}

function list(value: unknown, length: number, max: number): number[] {
  const out = new Array<number>(length).fill(0);
  if (!Array.isArray(value) || value.length !== length) return out;
  for (let i = 0; i < length; i++) out[i] = num(value[i], 0, max, 0);
  return out;
}

/** Upgrades older formats to the current one; null when the data cannot be used. */
function migrate(data: Fields): Fields | null {
  // Only version 1 exists so far; a later version would convert from it here.
  return data.v === MEMORY_VERSION ? data : null;
}

/**
 * Checks stored data and fills in anything missing or out of range. Null when it is not a
 * memory at all, comes from a newer version, or has no usable time stamp.
 */
export function parseMemory(data: unknown): SavedMemory | null {
  if (!isObject(data)) return null;
  const d = migrate(data);
  if (!d) return null;
  const clock = num(d.clock, -Number.MAX_VALUE, Number.MAX_VALUE, Number.NaN);
  if (Number.isNaN(clock)) return null;
  const h = isObject(d.habituation) ? d.habituation : {};
  const nest = isObject(d.nest) ? d.nest : {};
  const stamp = (value: unknown) => num(value, NEVER, Number.MAX_VALUE, NEVER);
  const habituation = { tap: 1, flick: 1, splash: 1 };
  for (const kind of STIMULI) habituation[kind] = num(h[kind], HABIT_FLOOR, 1, 1);
  return {
    v: MEMORY_VERSION,
    clock,
    trust: num(d.trust, -1, 1, 0),
    trustDay: num(d.trustDay, 0, Number.MAX_VALUE, 0),
    gainedToday: num(d.gainedToday, 0, 1, 0),
    habituation,
    routine: list(d.routine, ROUTINE_SLOTS, 100),
    place: list(d.place, PLACE_CELLS, 100),
    familiarity: list(d.familiarity, PLACE_CELLS, 1),
    lastFedClock: stamp(d.lastFedClock),
    lastAteClock: stamp(d.lastAteClock),
    lastScareClock: stamp(d.lastScareClock),
    begCooldownSec: num(d.begCooldownSec, 0, 3600, 0),
    hunger: num(d.hunger, 0, 1, 0.5),
    nest: { size: num(nest.size, 0, 1, 0), tendedClock: stamp(nest.tendedClock) },
  };
}

/**
 * Puts a saved memory into a freshly created world and catches up on the time the wallpaper
 * was off (if the clock went back, nothing is caught up). Returns the gap (s).
 */
export function restoreMemory(world: World, saved: Readonly<SavedMemory>): number {
  const now = world.clockSec;
  // Time stamps from a clock that has since gone back are treated as just now.
  const past = (stamp: number) => Math.min(stamp, now);
  const m = world.fish.memory;
  m.trust = saved.trust;
  m.trustDay = saved.trustDay;
  m.gainedToday = saved.gainedToday;
  for (const kind of STIMULI) m.habituation[kind] = saved.habituation[kind];
  m.routine = saved.routine.slice();
  m.place = saved.place.slice();
  m.familiarity = saved.familiarity.slice();
  m.lastFedClock = past(saved.lastFedClock);
  m.lastAteClock = past(saved.lastAteClock);
  m.lastScareClock = past(saved.lastScareClock);
  m.begCooldownSec = saved.begCooldownSec;
  m.expectedAt = -1;
  world.fish.mind.hunger = saved.hunger;
  world.nest.size = saved.nest.size;
  world.nest.tendedClock = past(saved.nest.tendedClock);
  const gap = Math.max(now - saved.clock, 0);
  if (gap > 0) catchUp(world, gap);
  return gap;
}
