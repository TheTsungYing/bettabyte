import { clamp } from '../sim/math';

export interface PointerPosition {
  readonly x: number;
  readonly y: number;
}

/** Maps client pixels to [-1, 1] on both axes (+x right, +y up). */
export function normalizePointer(
  clientX: number,
  clientY: number,
  width: number,
  height: number,
): PointerPosition {
  if (!(width > 0) || !(height > 0)) return { x: 0, y: 0 };
  return {
    x: clamp((clientX / width) * 2 - 1, -1, 1),
    y: clamp(1 - (clientY / height) * 2, -1, 1),
  };
}

export interface PointerTracker {
  /** Last known pointer position, or null before the first move and after it leaves the page. */
  readonly position: PointerPosition | null;
  /**
   * CSS pixels the pointer would cover in one sim step of `dtSec` at its average speed since
   * the previous call; then resets. The sim runs at 10 Hz while Lively forwards 40-60 moves a
   * second, so a fast shake can end a tick where it started: the path length still shows how
   * hard the pointer moved. Averaging over the real time elapsed keeps a stall (a throttled
   * tab, or resuming after a Lively pause) from arriving as one huge flick.
   */
  takeTravel(nowMs: number, dtSec: number): number;
  dispose(): void;
}

export function trackPointer(target: Window = window): PointerTracker {
  let position: PointerPosition | null = null;
  let lastX = 0;
  let lastY = 0;
  let travel = 0;
  let takenAtMs: number | null = null;
  const onMove = (event: PointerEvent) => {
    if (position !== null) travel += Math.hypot(event.clientX - lastX, event.clientY - lastY);
    lastX = event.clientX;
    lastY = event.clientY;
    position = normalizePointer(
      event.clientX,
      event.clientY,
      target.innerWidth,
      target.innerHeight,
    );
  };
  // In a browser the pointer can leave the page. Moving to another monitor under Lively only
  // stops the moves, which the sim treats as a still pointer instead.
  const root = target.document.documentElement;
  const onLeave = () => {
    position = null;
  };
  target.addEventListener('pointermove', onMove, { passive: true });
  root.addEventListener('pointerleave', onLeave);
  return {
    get position() {
      return position;
    },
    takeTravel(nowMs, dtSec) {
      const elapsedSec = takenAtMs === null ? dtSec : (nowMs - takenAtMs) / 1000;
      takenAtMs = nowMs;
      const value = elapsedSec > dtSec ? (travel * dtSec) / elapsedSec : travel;
      travel = 0;
      return value;
    },
    dispose() {
      target.removeEventListener('pointermove', onMove);
      root.removeEventListener('pointerleave', onLeave);
    },
  };
}
