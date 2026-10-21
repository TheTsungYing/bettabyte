import { parseMemory, restoreMemory, snapshotMemory } from '../sim/memory-codec';
import type { World } from '../sim/world';
import type { SafeStorage } from './storage';

/**
 * Keeps what the fish has learned across launches (ADR 0006). Lively wipes localStorage on every
 * launch unless the owner turns on its disk cache, so a missing memory is normal: the fish then
 * starts as a stranger and learns until the next launch.
 */
export const MEMORY_KEY = 'bettabyte.memory';
export const SAVE_EVERY_MS = 60_000;

/** Where this launch's memory came from. */
export type MemorySource =
  | { readonly kind: 'restored'; readonly savedClock: number; readonly gapSec: number }
  /** Nothing saved: a first launch, a new wallpaper folder, or Lively's disk cache is off. */
  | { readonly kind: 'none' }
  /** Something was saved but could not be used (damaged, or from a newer version). */
  | { readonly kind: 'unreadable' };

export interface MemoryStatus {
  readonly source: MemorySource;
  /** Local clock (s) of the latest save that reached storage, or null. */
  readonly savedClock: number | null;
  /** The latest save did not reach persistent storage. */
  readonly failing: boolean;
}

export interface MemoryStore {
  readonly status: MemoryStatus;
  /** Writes the memory now, unless the sim has not moved since the last write. */
  save(): void;
  /** Saves every SAVE_EVERY_MS, and when the page goes away. */
  start(target?: Pick<Window, 'addEventListener' | 'removeEventListener'>): void;
  stop(): void;
}

/** The storage key for this fish: a seed from the URL is a different fish from the wallpaper's. */
export function memoryKey(seedFromUrl: number | null): string {
  return seedFromUrl === null ? MEMORY_KEY : `${MEMORY_KEY}.seed-${seedFromUrl}`;
}

/** Reads the saved memory into a freshly created world. */
export function loadMemory(world: World, storage: SafeStorage, key = MEMORY_KEY): MemorySource {
  const text = storage.get(key);
  if (text === null) return { kind: 'none' };
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return { kind: 'unreadable' };
  }
  const saved = parseMemory(data);
  if (!saved) return { kind: 'unreadable' };
  const gapSec = restoreMemory(world, saved);
  return { kind: 'restored', savedClock: saved.clock, gapSec };
}

export function createMemoryStore(
  world: World,
  storage: SafeStorage,
  source: MemorySource,
  key = MEMORY_KEY,
): MemoryStore {
  const status = { source, savedClock: null as number | null, failing: false };
  // What was just loaded is already in storage; the first write waits for the sim to move.
  let savedTick = world.tick;
  let timer: ReturnType<typeof setInterval> | null = null;
  let host: Pick<Window, 'addEventListener' | 'removeEventListener'> | null = null;

  function save(): void {
    // Paused (Lively keeps timers running): nothing new to write.
    if (world.tick === savedTick) return;
    const snapshot = snapshotMemory(world);
    const kept = storage.set(key, JSON.stringify(snapshot));
    savedTick = world.tick;
    status.failing = !kept;
    if (kept) status.savedClock = snapshot.clock;
  }

  const onLeave = () => save();

  return {
    status,
    save,
    start(target = window) {
      if (timer !== null) return;
      timer = setInterval(save, SAVE_EVERY_MS);
      host = target;
      // Lively may end the player without either; then at most a minute is lost.
      target.addEventListener('pagehide', onLeave);
      target.addEventListener('beforeunload', onLeave);
    },
    stop() {
      if (timer !== null) clearInterval(timer);
      timer = null;
      host?.removeEventListener('pagehide', onLeave);
      host?.removeEventListener('beforeunload', onLeave);
      host = null;
    },
  };
}
