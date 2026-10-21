/**
 * Whether anyone has touched the mouse lately. Lively forwards pointer moves even over other
 * windows, so a long stretch without any usually means the owner is away, or reading or watching
 * something without the mouse: the loop can drop to a lower frame rate (ADR 0004).
 */
export const QUIET_AFTER_MS = 180_000;
/** Frame-rate ceiling while the fish sleeps or nobody has moved the mouse for a while. */
export const LOW_FPS = 20;

export interface ActivityTracker {
  /** No pointer move or press for QUIET_AFTER_MS. */
  isQuiet(nowMs: number): boolean;
  dispose(): void;
}

export function trackActivity(
  target: Pick<Window, 'addEventListener' | 'removeEventListener'> = window,
  nowMs: () => number = () => performance.now(),
): ActivityTracker {
  let lastActiveMs = nowMs();
  const onActive = () => {
    lastActiveMs = nowMs();
  };
  target.addEventListener('pointermove', onActive, { passive: true });
  target.addEventListener('pointerdown', onActive, { passive: true });
  return {
    isQuiet(now) {
      return now - lastActiveMs >= QUIET_AFTER_MS;
    },
    dispose() {
      target.removeEventListener('pointermove', onActive);
      target.removeEventListener('pointerdown', onActive);
    },
  };
}

/** The loop's frame-rate cap: the owner's setting, lowered while asleep or quiet. */
export function frameRateFor(settingCap: number, asleep: boolean, quiet: boolean): number {
  return asleep || quiet ? Math.min(settingCap, LOW_FPS) : settingCap;
}
