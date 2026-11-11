import * as THREE from 'three';

/**
 * Frees a static geometry's vertex and index arrays once the GPU holds its copy: three would keep
 * them to re-upload after a context loss, and we reload instead (`reloadOnContextLoss`). Only for
 * geometry that is never read or changed again on the CPU; its bounds are settled here, before
 * the arrays go.
 */
export function releaseGeometryAfterUpload(geometry: THREE.BufferGeometry): void {
  if (!geometry.boundingSphere) geometry.computeBoundingSphere();
  if (!geometry.boundingBox) geometry.computeBoundingBox();
  for (const attribute of [...Object.values(geometry.attributes), geometry.index]) {
    if (!(attribute instanceof THREE.BufferAttribute)) continue;
    attribute.onUpload(() => {
      // An empty array of the same kind rather than null: three still reads its type.
      attribute.array = attribute.array.slice(0, 0);
    });
  }
}
