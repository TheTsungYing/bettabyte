import type { EventLog } from './event-log';

export interface StallDetector {
  /** Call on every rAF callback; returns true when the gap since the previous one was a stall. */
  frame(nowMs: number): boolean;
  /** Call on every timer tick; ticks counted during a stall show whether JS kept running. */
  tick(): void;
  reset(): void;
  readonly lastGapMs: number;
  readonly lastGapTicks: number;
}

export const STALL_THRESHOLD_MS = 1000;

export function createStallDetector(thresholdMs = STALL_THRESHOLD_MS): StallDetector {
  let lastFrameMs: number | null = null;
  let ticks = 0;
  let lastGapMs = 0;
  let lastGapTicks = 0;

  return {
    frame(nowMs) {
      const gap = lastFrameMs === null ? 0 : nowMs - lastFrameMs;
      lastFrameMs = nowMs;
      const stalled = gap > thresholdMs;
      if (stalled) {
        lastGapMs = gap;
        lastGapTicks = ticks;
      }
      ticks = 0;
      return stalled;
    },
    tick() {
      ticks++;
    },
    reset() {
      lastFrameMs = null;
      ticks = 0;
    },
    get lastGapMs() {
      return lastGapMs;
    },
    get lastGapTicks() {
      return lastGapTicks;
    },
  };
}

type PageTarget = Pick<
  Window,
  'addEventListener' | 'removeEventListener' | 'innerWidth' | 'innerHeight'
>;
type PageDocument = Pick<Document, 'addEventListener' | 'removeEventListener' | 'visibilityState'>;

/**
 * Logs the DOM events phase 0 needs to observe inside Lively. Always installed, so events that
 * arrive before the overlay is switched on (Lively fires properties on load) are not lost.
 */
export function watchPageEvents(
  log: EventLog,
  target: PageTarget = window,
  doc: PageDocument = document,
  now: () => number = Date.now,
): () => void {
  const onPointerMove = (e: PointerEvent) =>
    log.pushPoint('pointermove', e.clientX, e.clientY, e.pointerType, now());
  const onMouseMove = (e: MouseEvent) =>
    log.pushPoint('mousemove', e.clientX, e.clientY, '', now());
  const onPointerDown = (e: PointerEvent) =>
    log.pushPoint('pointerdown', e.clientX, e.clientY, `${e.pointerType} btn${e.button}`, now());
  const onClick = (e: MouseEvent) =>
    log.pushPoint('click', e.clientX, e.clientY, `btn${e.button} detail${e.detail}`, now());
  const onResize = () => log.push('resize', `${target.innerWidth}x${target.innerHeight}`, now());
  const onVisibility = () => log.push('visibility', doc.visibilityState, now());

  const options = { passive: true };
  target.addEventListener('pointermove', onPointerMove, options);
  target.addEventListener('mousemove', onMouseMove, options);
  target.addEventListener('pointerdown', onPointerDown, options);
  target.addEventListener('click', onClick, options);
  target.addEventListener('resize', onResize, options);
  doc.addEventListener('visibilitychange', onVisibility);

  return () => {
    target.removeEventListener('pointermove', onPointerMove);
    target.removeEventListener('mousemove', onMouseMove);
    target.removeEventListener('pointerdown', onPointerDown);
    target.removeEventListener('click', onClick);
    target.removeEventListener('resize', onResize);
    doc.removeEventListener('visibilitychange', onVisibility);
  };
}
