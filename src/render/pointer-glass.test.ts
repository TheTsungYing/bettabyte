import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { vec3 } from '../sim/vec3';
import type { TankBounds } from '../sim/world';
import { glassUnitsPerPixel, pointerToGlass } from './pointer-glass';

const BOUNDS: TankBounds = { halfWidth: 1.6, halfHeight: 0.9, halfDepth: 0.6 };

function camera(): THREE.PerspectiveCamera {
  const c = new THREE.PerspectiveCamera(40, 16 / 9, 0.1, 30);
  c.position.set(0, 0, 5);
  c.lookAt(0, 0, 0);
  c.updateMatrixWorld();
  return c;
}

describe('pointerToGlass', () => {
  it('puts the screen centre on the middle of the front glass', () => {
    const out = pointerToGlass(camera(), BOUNDS, 0, 0, vec3());
    expect(out.x).toBeCloseTo(0);
    expect(out.y).toBeCloseTo(0);
    expect(out.z).toBe(BOUNDS.halfDepth);
  });

  it('moves right and up with the pointer, and stays on the glass', () => {
    const out = pointerToGlass(camera(), BOUNDS, 0.5, 0.5, vec3());
    expect(out.x).toBeGreaterThan(0);
    expect(out.y).toBeGreaterThan(0);
    const corner = pointerToGlass(camera(), BOUNDS, 1, -1, vec3());
    expect(corner.x).toBeLessThanOrEqual(BOUNDS.halfWidth * 1.05);
    expect(corner.y).toBeGreaterThanOrEqual(-BOUNDS.halfHeight);
  });

  it('agrees with the pixel scale used for pointer travel', () => {
    const c = camera();
    const heightPx = 1080;
    const a = pointerToGlass(c, BOUNDS, 0, 0, vec3());
    // 100 px up: 200 / 1080 in NDC.
    const b = pointerToGlass(c, BOUNDS, 0, 200 / heightPx, vec3());
    expect(b.y - a.y).toBeCloseTo(100 * glassUnitsPerPixel(c, BOUNDS, heightPx), 5);
  });
});
