export interface SafeStorage {
  get(key: string): string | null;
  /** Returns true when the value reached persistent storage (it is always kept in memory). */
  set(key: string, value: string): boolean;
  remove(key: string): void;
}

type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

function defaultBacking(): StorageLike | null {
  return typeof localStorage === 'undefined' ? null : localStorage;
}

/**
 * localStorage wrapper that never throws (private mode, quota, disabled storage)
 * and falls back to an in-memory map for the lifetime of the page.
 */
export function createSafeStorage(
  resolveBacking: () => StorageLike | null = defaultBacking,
): SafeStorage {
  const memory = new Map<string, string>();

  const backing = (): StorageLike | null => {
    try {
      return resolveBacking();
    } catch {
      return null;
    }
  };

  return {
    get(key) {
      try {
        const value = backing()?.getItem(key) ?? null;
        if (value !== null) return value;
      } catch {
        // Fall back to memory.
      }
      return memory.get(key) ?? null;
    },
    set(key, value) {
      memory.set(key, value);
      try {
        const store = backing();
        if (!store) return false;
        store.setItem(key, value);
        return true;
      } catch {
        return false;
      }
    },
    remove(key) {
      memory.delete(key);
      try {
        backing()?.removeItem(key);
      } catch {
        // Nothing else to clean up.
      }
    },
  };
}
