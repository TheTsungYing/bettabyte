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
  /**
   * Something was saved but could not be used (damaged, or from a newer version). The original
   * text was copied to `unreadableKey(key)` before anything could overwrite it; `backedUp` says
   * whether that copy reached persistent storage.
   */
  | { readonly kind: 'unreadable'; readonly backedUp: boolean };

export interface MemoryStatus {
  readonly source: MemorySource;
  /** Local clock (s) of the latest save that reached storage, or null. */
  readonly savedClock: number | null;
  /** The latest save did not reach persistent storage. */
  readonly failing: boolean;
}

type EventHost = Pick<Window, 'addEventListener' | 'removeEventListener'>;
type PageHost = Pick<Document, 'visibilityState' | 'addEventListener' | 'removeEventListener'>;

export interface MemoryStore {
  readonly status: MemoryStatus;
  /** Writes the memory now, unless it is the same as what was last written. */
  save(): void;
  /**
   * Saves every SAVE_EVERY_MS, when the page is hidden, and when it goes away. Lively's own pause
   * reaches the page through its bridge, not as an event here: call `save()` from that handler.
   */
  start(target?: EventHost, page?: PageHost): void;
  stop(): void;
}

/** The storage key for this fish: a seed from the URL is a different fish from the wallpaper's. */
export function memoryKey(seedFromUrl: number | null): string {
  return seedFromUrl === null ? MEMORY_KEY : `${MEMORY_KEY}.seed-${seedFromUrl}`;
}

/** Where an unreadable save is kept aside; only the latest one is kept. */
export function unreadableKey(key: string): string {
  return `${key}.unreadable`;
}

/**
 * Reads the saved memory into a freshly created world. A save that cannot be used is copied
 * aside first: the next save overwrites `key`, and a newer version's save is still worth keeping.
 */
export function loadMemory(world: World, storage: SafeStorage, key = MEMORY_KEY): MemorySource {
  const text = storage.get(key);
  if (text === null) return { kind: 'none' };
  const unreadable = (): MemorySource => ({
    kind: 'unreadable',
    backedUp: storage.set(unreadableKey(key), text),
  });
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return unreadable();
  }
  const saved = parseMemory(data);
  if (!saved) return unreadable();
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
  // Compared by content rather than by sim tick, so a change made while the sim stands still
  // (the debug panel's memory sliders, "forget everything") is still written. Starts as the
  // world as loaded: until something changes there is nothing new to write.
  let savedText = JSON.stringify(snapshotMemory(world));
  let timer: ReturnType<typeof setInterval> | null = null;
  let host: EventHost | null = null;
  let pageHost: PageHost | null = null;

  function save(): void {
    const snapshot = snapshotMemory(world);
    const text = JSON.stringify(snapshot);
    // Paused (Lively keeps timers running): nothing new to write.
    if (text === savedText) return;
    const kept = storage.set(key, text);
    // A write that did not reach storage is tried again next time.
    if (kept) savedText = text;
    status.failing = !kept;
    if (kept) status.savedClock = snapshot.clock;
  }

  const onLeave = () => save();
  const onVisibility = () => {
    if (pageHost?.visibilityState === 'hidden') save();
  };

  return {
    status,
    save,
    start(target = window, page = typeof document === 'undefined' ? undefined : document) {
      if (timer !== null) return;
      timer = setInterval(save, SAVE_EVERY_MS);
      host = target;
      pageHost = page ?? null;
      // Lively may end the player without either; then at most a minute is lost.
      target.addEventListener('pagehide', onLeave);
      target.addEventListener('beforeunload', onLeave);
      // Hiding stops the sim (pauseWhenHidden) and is often the last thing before the end.
      page?.addEventListener('visibilitychange', onVisibility);
    },
    stop() {
      if (timer !== null) clearInterval(timer);
      timer = null;
      host?.removeEventListener('pagehide', onLeave);
      host?.removeEventListener('beforeunload', onLeave);
      pageHost?.removeEventListener('visibilitychange', onVisibility);
      host = null;
      pageHost = null;
    },
  };
}
