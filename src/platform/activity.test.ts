import { describe, expect, it } from 'vitest';
import { frameRateFor, LOW_FPS, QUIET_AFTER_MS, trackActivity } from './activity';
import { resolveSeed, seedFromOrigin } from './seed';

function fakeWindow() {
  const listeners = new Map<string, () => void>();
  return {
    fire: (type: string) => listeners.get(type)?.(),
    listeners,
    addEventListener: (type: string, fn: () => void) => listeners.set(type, fn),
    removeEventListener: (type: string) => listeners.delete(type),
  };
}

describe('activity', () => {
  it('goes quiet after three minutes without a move or a press, and wakes on either', () => {
    let now = 0;
    const host = fakeWindow();
    const activity = trackActivity(host as never, () => now);
    now = QUIET_AFTER_MS - 1;
    expect(activity.isQuiet(now)).toBe(false);
    now = QUIET_AFTER_MS;
    expect(activity.isQuiet(now)).toBe(true);
    host.fire('pointermove');
    expect(activity.isQuiet(now)).toBe(false);
    now += QUIET_AFTER_MS;
    expect(activity.isQuiet(now)).toBe(true);
    host.fire('pointerdown');
    expect(activity.isQuiet(now)).toBe(false);
    activity.dispose();
    expect(host.listeners.size).toBe(0);
  });

  it('drops to 20 fps asleep or quiet, never above the owner setting', () => {
    expect(frameRateFor(30, false, false)).toBe(30);
    expect(frameRateFor(30, true, false)).toBe(LOW_FPS);
    expect(frameRateFor(30, false, true)).toBe(LOW_FPS);
    expect(frameRateFor(60, false, true)).toBe(LOW_FPS);
    expect(frameRateFor(20, true, true)).toBe(20);
  });
});

describe('seed', () => {
  it('is the same for the same wallpaper origin and differs between installs', () => {
    const a = 'https://231cb5c2a9538068.localhost';
    const b = 'https://2ee7267694e27843.localhost';
    expect(seedFromOrigin(a)).toBe(seedFromOrigin(a));
    expect(seedFromOrigin(a)).not.toBe(seedFromOrigin(b));
    expect(resolveSeed('', a)).toEqual({ value: seedFromOrigin(a), source: 'origin' });
  });

  it('takes ?seed=N over the origin, and ignores a malformed one', () => {
    expect(resolveSeed('?seed=12', 'http://localhost:5173')).toEqual({ value: 12, source: 'url' });
    expect(resolveSeed('?seed=abc', 'http://localhost:5173').source).toBe('origin');
  });
});
