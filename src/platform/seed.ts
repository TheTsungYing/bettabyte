/** Where the fish's seed (and so its inborn temperament) came from. */
export interface SeedInfo {
  value: number;
  /** `url`: `?seed=N`; `origin`: derived from the wallpaper's origin, the same every launch. */
  source: 'url' | 'origin';
}

/**
 * FNV-1a over the page origin. Lively serves a wallpaper from `https://<hash>.localhost`, the
 * hash following the wallpaper's folder (ADR 0006), so the same wallpaper gets the same fish on
 * every launch without storing anything, and a fresh install gets a fish of its own.
 */
export function seedFromOrigin(origin: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < origin.length; i++) {
    hash ^= origin.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/** `?seed=N` wins (tests, comparing fish); otherwise the wallpaper's origin decides. */
export function resolveSeed(search: string, origin: string): SeedInfo {
  const fromUrl = new URLSearchParams(search).get('seed');
  if (fromUrl !== null && /^\d+$/.test(fromUrl)) {
    return { value: Number(fromUrl) >>> 0, source: 'url' };
  }
  return { value: seedFromOrigin(origin), source: 'origin' };
}
