import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { releaseGeometryAfterUpload } from './geometry-release';

describe('releaseGeometryAfterUpload', () => {
  it('drops the vertex and index arrays once they are uploaded, keeping counts and bounds', () => {
    const geometry = new THREE.PlaneGeometry(2, 2, 4, 4);
    const position = geometry.getAttribute('position');
    const index = geometry.index as THREE.BufferAttribute;
    const vertices = position.count;
    const indices = index.count;
    releaseGeometryAfterUpload(geometry);
    expect(position.array.length).toBeGreaterThan(0);

    // What three calls right after it has copied each array to the GPU.
    for (const attribute of [...Object.values(geometry.attributes), index]) {
      (attribute as THREE.BufferAttribute).onUploadCallback();
    }
    expect(position.array.length).toBe(0);
    expect(position.array).toBeInstanceOf(Float32Array);
    expect(index.array.length).toBe(0);
    expect(position.count).toBe(vertices);
    expect(index.count).toBe(indices);
    expect(geometry.boundingSphere?.radius).toBeCloseTo(Math.SQRT2);
    expect(geometry.boundingBox?.max.x).toBeCloseTo(1);
  });
});
