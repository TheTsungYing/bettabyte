import type { TankBounds } from './locomotion';
import type { PointerStimulus } from './perception';
import { distanceVec3, setVec3, type Vec3, vec3 } from './vec3';

/**
 * Scripted pointer for tests: moves a point over the front glass and reports the stimulus the
 * platform would send, including the path travelled since the previous step.
 */
export interface ScriptedPointer {
  /** Moves to (x, y) on the glass; returns this step's input. */
  moveTo(x: number, y: number): PointerStimulus;
  /** Stays put (still pointer). */
  hold(): PointerStimulus;
  /** The pointer leaves the page. */
  leave(): PointerStimulus;
  readonly position: Readonly<Vec3>;
}

export function scriptedPointer(bounds: TankBounds, x = 0, y = 0): ScriptedPointer {
  const position = setVec3(vec3(), x, y, bounds.halfDepth);
  const next = vec3();
  let onPage = false;
  return {
    moveTo(nx, ny) {
      setVec3(next, nx, ny, bounds.halfDepth);
      const travel = onPage ? distanceVec3(next, position) : 0;
      setVec3(position, nx, ny, bounds.halfDepth);
      onPage = true;
      return { pointer: position, pointerTravel: travel };
    },
    hold() {
      onPage = true;
      return { pointer: position, pointerTravel: 0 };
    },
    leave() {
      onPage = false;
      return { pointer: null, pointerTravel: 0 };
    },
    position,
  };
}
