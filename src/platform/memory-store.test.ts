import { afterEach, describe, expect, it, vi } from 'vitest';
import { createWorld, stepWorld } from '../sim/world';
import {
  createMemoryStore,
  loadMemory,
  MEMORY_KEY,
  memoryKey,
  SAVE_EVERY_MS,
  unreadableKey,
} from './memory-store';
import { createSafeStorage } from './storage';

function mapStorage() {
  const map = new Map<string, string>();
  return {
    map,
    storage: createSafeStorage(() => ({
      getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: string) => void map.set(k, v),
      removeItem: (k: string) => void map.delete(k),
    })),
  };
}

const NO_POINTER = { pointer: null, pointerTravel: 0 };

function fakeWindow() {
  const listeners = new Map<string, () => void>();
  return {
    listeners,
    addEventListener: (type: string, fn: () => void) => listeners.set(type, fn),
    removeEventListener: (type: string) => listeners.delete(type),
  };
}

function fakePage() {
  const listeners = new Map<string, () => void>();
  const page = {
    listeners,
    visibilityState: 'visible' as DocumentVisibilityState,
    addEventListener: (type: string, fn: () => void) => listeners.set(type, fn),
    removeEventListener: (type: string) => listeners.delete(type),
    setHidden(hidden: boolean) {
      page.visibilityState = hidden ? 'hidden' : 'visible';
      listeners.get('visibilitychange')?.();
    },
  };
  return page;
}

afterEach(() => {
  vi.useRealTimers();
});

describe('memory store', () => {
  it('starts fresh when nothing was saved (a first launch, or the disk cache is off)', () => {
    const { storage } = mapStorage();
    expect(loadMemory(createWorld(1), storage)).toEqual({ kind: 'none' });
  });

  it('saves every minute while the sim runs, and reads it back on the next launch', () => {
    vi.useFakeTimers();
    const { map, storage } = mapStorage();
    const world = createWorld(1);
    world.fish.memory.trust = 0.5;
    const store = createMemoryStore(world, storage, { kind: 'none' });
    store.start(fakeWindow() as never);
    vi.advanceTimersByTime(SAVE_EVERY_MS);
    expect(map.has(MEMORY_KEY)).toBe(false); // the sim has not moved: nothing new
    stepWorld(world, 0.1, NO_POINTER);
    vi.advanceTimersByTime(SAVE_EVERY_MS);
    expect(map.has(MEMORY_KEY)).toBe(true);
    expect(store.status.savedClock).not.toBeNull();
    expect(store.status.failing).toBe(false);
    store.stop();

    const next = createWorld(1);
    const source = loadMemory(next, storage);
    expect(source.kind).toBe('restored');
    expect(next.fish.memory.trust).toBeCloseTo(0.5, 3);
  });

  it('saves when the page goes away', () => {
    const { map, storage } = mapStorage();
    const world = createWorld(1);
    const host = fakeWindow();
    const store = createMemoryStore(world, storage, { kind: 'none' });
    store.start(host as never);
    stepWorld(world, 0.1, NO_POINTER);
    host.listeners.get('pagehide')?.();
    expect(map.has(MEMORY_KEY)).toBe(true);
    store.stop();
    expect(host.listeners.size).toBe(0);
  });

  it('saves at once when the page is hidden, even just after the minute save', () => {
    vi.useFakeTimers();
    const { map, storage } = mapStorage();
    const world = createWorld(1);
    const page = fakePage();
    const store = createMemoryStore(world, storage, { kind: 'none' });
    store.start(fakeWindow() as never, page as never);
    stepWorld(world, 0.1, NO_POINTER);
    vi.advanceTimersByTime(SAVE_EVERY_MS);
    const timed = map.get(MEMORY_KEY);
    stepWorld(world, 60, NO_POINTER);
    page.setHidden(true);
    expect(map.get(MEMORY_KEY)).not.toBe(timed);
    expect(JSON.parse(map.get(MEMORY_KEY) ?? '{}').clock).toBe(Math.round(world.clockSec));
    // Showing the page again saves nothing.
    map.delete(MEMORY_KEY);
    page.setHidden(false);
    expect(map.has(MEMORY_KEY)).toBe(false);
    store.stop();
    expect(page.listeners.size).toBe(0);
  });

  it('writes the last steps when Lively pauses, even just after the minute save', () => {
    vi.useFakeTimers();
    const { map, storage } = mapStorage();
    const world = createWorld(1);
    const store = createMemoryStore(world, storage, { kind: 'none' });
    store.start(fakeWindow() as never, fakePage() as never);
    stepWorld(world, 0.1, NO_POINTER);
    vi.advanceTimersByTime(SAVE_EVERY_MS);
    stepWorld(world, 30, NO_POINTER);
    world.fish.memory.trust = 0.4;
    // What main.ts does on Lively's pause callback.
    store.save();
    const saved = JSON.parse(map.get(MEMORY_KEY) ?? '{}');
    expect(saved.clock).toBe(Math.round(world.clockSec));
    expect(saved.trust).toBeCloseTo(0.4, 3);
    store.stop();
  });

  it('writes a change made while the sim stands still (the debug panel)', () => {
    const { map, storage } = mapStorage();
    const world = createWorld(1);
    const store = createMemoryStore(world, storage, { kind: 'none' });
    store.save();
    expect(map.has(MEMORY_KEY)).toBe(false);
    world.fish.memory.trust = 0.7;
    store.save();
    expect(JSON.parse(map.get(MEMORY_KEY) ?? '{}').trust).toBeCloseTo(0.7, 3);
  });

  it('reports a damaged save, keeps a copy of it and starts fresh instead', () => {
    const { map, storage } = mapStorage();
    map.set(MEMORY_KEY, '{not json');
    const world = createWorld(1);
    expect(loadMemory(world, storage)).toEqual({ kind: 'unreadable', backedUp: true });
    expect(world.fish.memory.trust).toBe(0);
    expect(map.get(unreadableKey(MEMORY_KEY))).toBe('{not json');
  });

  it('keeps the copy of a newer version save when the next save overwrites it', () => {
    const { map, storage } = mapStorage();
    const newer = JSON.stringify({ v: 999, clock: 1, trust: 0.9 });
    map.set(unreadableKey(MEMORY_KEY), 'an older unreadable save');
    map.set(MEMORY_KEY, newer);
    const world = createWorld(1);
    const source = loadMemory(world, storage);
    expect(source).toEqual({ kind: 'unreadable', backedUp: true });
    // Only the latest copy is kept.
    expect(map.get(unreadableKey(MEMORY_KEY))).toBe(newer);

    const store = createMemoryStore(world, storage, source);
    stepWorld(world, 0.1, NO_POINTER);
    store.save();
    expect(map.get(MEMORY_KEY)).not.toBe(newer);
    expect(map.get(unreadableKey(MEMORY_KEY))).toBe(newer);
  });

  it('says so when the copy of an unreadable save could not be kept', () => {
    const map = new Map([[MEMORY_KEY, '{not json']]);
    const storage = createSafeStorage(() => ({
      getItem: (k: string) => map.get(k) ?? null,
      setItem: () => {
        throw new Error('quota');
      },
      removeItem: (k: string) => void map.delete(k),
    }));
    expect(loadMemory(createWorld(1), storage)).toEqual({ kind: 'unreadable', backedUp: false });
  });

  it('keeps going, and says so, when storage refuses to write', () => {
    const storage = createSafeStorage(() => null);
    const world = createWorld(1);
    const store = createMemoryStore(world, storage, { kind: 'none' });
    stepWorld(world, 0.1, NO_POINTER);
    store.save();
    expect(store.status.failing).toBe(true);
    expect(store.status.savedClock).toBeNull();
  });

  it('keeps a fish picked by URL seed apart from the wallpaper fish', () => {
    expect(memoryKey(null)).toBe(MEMORY_KEY);
    expect(memoryKey(42)).not.toBe(MEMORY_KEY);
  });
});
