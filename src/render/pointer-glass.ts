import * as THREE from 'three';
import { clamp } from '../sim/math';
import type { TankBounds, Vec3 } from '../sim/world';

const ndc = new THREE.Vector3();
const direction = new THREE.Vector3();

/**
 * Where the pointer touches the front glass (z = +halfDepth), in tank coordinates: the owner's
 * finger outside the tank. `x`, `y` are normalized device coordinates (+y up). Writes `out`.
 * `above` lets the point rise that far over the water (a click in the strip of air feeds).
 */
export function pointerToGlass(
  camera: THREE.PerspectiveCamera,
  bounds: TankBounds,
  x: number,
  y: number,
  out: Vec3,
  above = 0,
): Vec3 {
  ndc.set(x, y, 0.5).unproject(camera);
  direction.copy(ndc).sub(camera.position);
  const t = direction.z !== 0 ? (bounds.halfDepth - camera.position.z) / direction.z : 0;
  // The frame shows a margin past the tank; a pointer there is held at the edge of the glass,
  // or the fish would remember (and go looking for) a spot outside its tank.
  out.x = clamp(camera.position.x + direction.x * t, -bounds.halfWidth, bounds.halfWidth);
  out.y = clamp(camera.position.y + direction.y * t, -bounds.halfHeight, bounds.halfHeight + above);
  out.z = bounds.halfDepth;
  return out;
}

/** Sim units on the front glass per CSS pixel of the canvas: converts pointer travel. */
export function glassUnitsPerPixel(
  camera: THREE.PerspectiveCamera,
  bounds: TankBounds,
  canvasHeightPx: number,
): number {
  const distance = Math.abs(camera.position.z - bounds.halfDepth);
  const visibleHeight = 2 * distance * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
  return canvasHeightPx > 0 ? visibleHeight / canvasHeightPx : 0;
}
