import { normalizePointer, type PointerPosition } from './input';

/**
 * Lively forwards every left click on the desktop to the wallpaper, including the owner's own
 * desktop work: double-clicking an icon to open it, dragging a selection box. Only single
 * clicks count; a click waits `doubleMs` to be sure it is not the first half of a double.
 */
export type ClickVerdict = 'single' | 'double' | 'drag' | 'unmatched';

export interface ClickFilterOptions {
  /** A second press within this long (and nearby) makes a double click. */
  readonly doubleMs: number;
  readonly nearPx: number;
  /** Moving further than this, or holding longer, makes it a drag. */
  readonly dragPx: number;
  readonly holdMs: number;
}

export const DEFAULT_CLICK_FILTER: ClickFilterOptions = {
  doubleMs: 400,
  nearPx: 12,
  dragPx: 6,
  holdMs: 800,
};

/** Ready clicks beyond this are dropped; nobody clicks that fast on purpose. */
const READY_CAPACITY = 4;

export interface ClickFilter {
  /** Button pressed at client (x, y) at `timeMs`; `position` is where it lands, normalized. */
  down(x: number, y: number, timeMs: number): void;
  up(x: number, y: number, timeMs: number, position: PointerPosition): void;
  /**
   * Moves single clicks that have waited out the double-click window into `out` (cleared
   * first); returns how many.
   */
  take(timeMs: number, out: PointerPosition[]): number;
  /** How the latest press was judged (debug panel). */
  readonly lastVerdict: ClickVerdict | null;
}

export function createClickFilter(options: ClickFilterOptions = DEFAULT_CLICK_FILTER): ClickFilter {
  let pressed = false;
  let downX = 0;
  let downY = 0;
  let downMs = 0;
  /** The second press of a double click: its release is swallowed too. */
  let swallow = false;
  let pending: { x: number; y: number; ms: number; position: PointerPosition } | null = null;
  const ready: PointerPosition[] = [];
  let lastVerdict: ClickVerdict | null = null;

  const mature = (timeMs: number) => {
    if (pending && timeMs - pending.ms >= options.doubleMs) {
      if (ready.length < READY_CAPACITY) ready.push(pending.position);
      pending = null;
      lastVerdict = 'single';
    }
  };

  return {
    down(x, y, timeMs) {
      mature(timeMs);
      // The focus change from another window to the desktop can eat one half of a click.
      if (pressed) lastVerdict = 'unmatched';
      if (pending && Math.hypot(x - pending.x, y - pending.y) <= options.nearPx) {
        pending = null;
        swallow = true;
        lastVerdict = 'double';
      }
      pressed = true;
      downX = x;
      downY = y;
      downMs = timeMs;
    },
    up(x, y, timeMs, position) {
      if (!pressed) {
        lastVerdict = 'unmatched';
        return;
      }
      pressed = false;
      if (swallow) {
        swallow = false;
        return;
      }
      const moved = Math.hypot(x - downX, y - downY);
      if (moved > options.dragPx || timeMs - downMs > options.holdMs) {
        lastVerdict = 'drag';
        return;
      }
      // A click still waiting elsewhere on the screen was not half of this one: let it through.
      if (pending && ready.length < READY_CAPACITY) ready.push(pending.position);
      pending = { x, y, ms: timeMs, position };
    },
    take(timeMs, out) {
      mature(timeMs);
      out.length = 0;
      for (const click of ready) out.push(click);
      ready.length = 0;
      return out.length;
    },
    get lastVerdict() {
      return lastVerdict;
    },
  };
}

export interface ClickTracker {
  readonly filter: ClickFilter;
  dispose(): void;
}

/** Feeds the page's left-button presses into a click filter. */
export function trackClicks(target: Window = window, filter = createClickFilter()): ClickTracker {
  const onDown = (event: PointerEvent) => {
    if (event.button === 0) filter.down(event.clientX, event.clientY, event.timeStamp);
  };
  const onUp = (event: PointerEvent) => {
    if (event.button !== 0) return;
    const position = normalizePointer(
      event.clientX,
      event.clientY,
      target.innerWidth,
      target.innerHeight,
    );
    filter.up(event.clientX, event.clientY, event.timeStamp, position);
  };
  target.addEventListener('pointerdown', onDown, { passive: true });
  target.addEventListener('pointerup', onUp, { passive: true });
  return {
    filter,
    dispose() {
      target.removeEventListener('pointerdown', onDown);
      target.removeEventListener('pointerup', onUp);
    },
  };
}
