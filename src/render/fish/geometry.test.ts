import type * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { DEFAULT_FISH_APPEARANCE as A } from './appearance';
import {
  bodySection,
  buildBodyGeometry,
  buildEyeGeometry,
  buildFinGeometry,
  FinKind,
} from './geometry';

function triangles(geometry: THREE.BufferGeometry): number {
  return (geometry.getIndex()?.count ?? 0) / 3;
}

function allFinite(attribute: THREE.BufferAttribute | THREE.InterleavedBufferAttribute): boolean {
  for (let i = 0; i < attribute.count * attribute.itemSize; i++) {
    if (!Number.isFinite(attribute.array[i])) return false;
  }
  return true;
}

describe('fish geometry', () => {
  it('builds a body of a few thousand triangles whose normals face outward', () => {
    const body = buildBodyGeometry(A);
    expect(triangles(body)).toBeGreaterThan(2000);
    expect(triangles(body)).toBeLessThan(5000);
    const position = body.getAttribute('position');
    const normal = body.getAttribute('normal');
    expect(allFinite(position)).toBe(true);
    const section = { halfHeight: 0, halfWidth: 0, centerY: 0 };
    let outward = 0;
    let checked = 0;
    for (let i = 0; i < position.count; i++) {
      const u = A.pivot - position.getX(i);
      if (u < 0.15 || u > 0.9) continue;
      bodySection(u, A, section);
      const fromAxis =
        (position.getY(i) - section.centerY) * normal.getY(i) + position.getZ(i) * normal.getZ(i);
      if (fromAxis > 0) outward++;
      checked++;
    }
    expect(outward / checked).toBeGreaterThan(0.99);
  });

  it('tags every fin vertex with its distance from the base and its kind', () => {
    const fins = buildFinGeometry(A);
    expect(fins.getAttribute('color').itemSize).toBe(4);
    const fin = fins.getAttribute('aFin');
    const kinds = new Set<number>();
    for (let i = 0; i < fin.count; i++) {
      expect(fin.getX(i)).toBeGreaterThanOrEqual(0);
      expect(fin.getX(i)).toBeLessThanOrEqual(1);
      kinds.add(fin.getY(i));
    }
    expect([...kinds].sort()).toEqual([FinKind.median, FinKind.pectoral, FinKind.pelvic]);
    expect(allFinite(fins.getAttribute('position'))).toBe(true);
  });

  it('makes the halfmoon tail span about half a circle behind the peduncle', () => {
    const fins = buildFinGeometry(A);
    const position = fins.getAttribute('position');
    let minY = Number.POSITIVE_INFINITY;
    let maxY = Number.NEGATIVE_INFINITY;
    let minX = Number.POSITIVE_INFINITY;
    for (let i = 0; i < position.count; i++) {
      minY = Math.min(minY, position.getY(i));
      maxY = Math.max(maxY, position.getY(i));
      minX = Math.min(minX, position.getX(i));
    }
    expect(maxY - minY).toBeGreaterThan(A.caudal.radius * 1.8);
    expect(A.pivot - 1 - minX).toBeGreaterThan(A.caudal.radius * 0.9);
  });

  it('puts one eye on each side of the head', () => {
    const eyes = buildEyeGeometry(A);
    const position = eyes.getAttribute('position');
    let left = 0;
    let right = 0;
    for (let i = 0; i < position.count; i++) {
      if (position.getZ(i) > 0) right++;
      else left++;
      expect(A.pivot - position.getX(i)).toBeLessThan(0.2);
    }
    expect(left).toBe(right);
  });
});
