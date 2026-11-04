import type * as THREE from 'three';

/**
 * Frees a loaded texture's decoded image once the GPU holds its copy: three would keep it to
 * re-upload after a context loss, about 4 MB for each 1024² map, and we reload instead
 * (`reloadOnContextLoss`). The texture must never be uploaded again afterwards.
 */
export function releaseImageAfterUpload(texture: THREE.Texture): void {
  texture.onUpdate = () => {
    texture.onUpdate = null;
    const image: unknown = texture.image;
    if (
      image &&
      typeof image === 'object' &&
      'close' in image &&
      typeof image.close === 'function'
    ) {
      image.close();
    }
  };
}
