import { afterEach, describe, expect, it, vi } from 'vitest';
import { createWorld, stepWorld } from '../sim/world';
import {
  createMemoryStore,
  loadMemory,
  MEMORY_KEY,
  memoryKey,
  SAVE_EVERY_MS,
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

  it('reports a damaged save and starts fresh instead', () => {
    const { map, storage } = mapStorage();
    map.set(MEMORY_KEY, '{not json');
    const world = createWorld(1);
    expect(loadMemory(world, storage)).toEqual({ kind: 'unreadable' });
    expect(world.fish.memory.trust).toBe(0);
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
