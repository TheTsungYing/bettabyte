import { describe, expect, it } from 'vitest';
import { createSafeStorage } from './storage';

function mapStorage() {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => {
      data.set(key, value);
    },
    removeItem: (key: string) => {
      data.delete(key);
    },
  };
}

describe('createSafeStorage', () => {
  it('round-trips through the backing storage', () => {
    const backing = mapStorage();
    const storage = createSafeStorage(() => backing);
    expect(storage.set('k', 'v')).toBe(true);
    expect(backing.data.get('k')).toBe('v');
    expect(storage.get('k')).toBe('v');
    storage.remove('k');
    expect(storage.get('k')).toBeNull();
  });

  it('falls back to memory when storage access throws', () => {
    const storage = createSafeStorage(() => {
      throw new Error('SecurityError');
    });
    expect(storage.get('k')).toBeNull();
    expect(storage.set('k', 'v')).toBe(false);
    expect(storage.get('k')).toBe('v');
  });

  it('keeps values in memory when writes fail (quota exceeded)', () => {
    const backing = {
      ...mapStorage(),
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
    };
    const storage = createSafeStorage(() => backing);
    expect(storage.set('k', 'v')).toBe(false);
    expect(storage.get('k')).toBe('v');
  });

  it('works when no storage is available at all', () => {
    const storage = createSafeStorage(() => null);
    expect(storage.set('k', 'v')).toBe(false);
    expect(storage.get('k')).toBe('v');
  });
});
