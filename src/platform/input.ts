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
  /** Last known pointer position, or null before the first move. */
  readonly position: PointerPosition | null;
  dispose(): void;
}

export function trackPointer(target: Window = window): PointerTracker {
  let position: PointerPosition | null = null;
  const onMove = (event: PointerEvent) => {
    position = normalizePointer(
      event.clientX,
      event.clientY,
      target.innerWidth,
      target.innerHeight,
    );
  };
  target.addEventListener('pointermove', onMove, { passive: true });
  return {
    get position() {
      return position;
    },
    dispose() {
      target.removeEventListener('pointermove', onMove);
    },
  };
}
