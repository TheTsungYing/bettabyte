import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import { releaseImageAfterUpload } from './texture-release';

describe('releaseImageAfterUpload', () => {
  it('closes the decoded image on the first upload only', () => {
    const close = vi.fn();
    const texture = new THREE.Texture({ close });
    releaseImageAfterUpload(texture);
    expect(close).not.toHaveBeenCalled();
    texture.onUpdate?.(texture);
    expect(close).toHaveBeenCalledTimes(1);
    expect(texture.onUpdate).toBeNull();
  });

  it('leaves an image it cannot close alone', () => {
    const texture = new THREE.Texture({ width: 1, height: 1 });
    releaseImageAfterUpload(texture);
    expect(() => texture.onUpdate?.(texture)).not.toThrow();
  });
});
