import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { DEFAULT_FISH_APPEARANCE as A } from './appearance';
import { injectFishDeform } from './deform';

describe('injectFishDeform', () => {
  it('hooks into the vertex shaders of the materials the fish uses', () => {
    for (const lib of [THREE.ShaderLib.physical, THREE.ShaderLib.standard]) {
      const source = injectFishDeform(lib.vertexShader, A);
      expect(source).toContain('fishDeform( fishPosition, objectNormal );');
      expect(source).toContain('transformed = fishPosition;');
      expect(source.indexOf('vec2 fishSpine')).toBeLessThan(source.indexOf('void main'));
      expect(source.indexOf('fishDeform( fishPosition')).toBeLessThan(
        source.indexOf('transformed = fishPosition'),
      );
    }
  });

  it('fails loudly if three renames the chunks it relies on', () => {
    expect(() => injectFishDeform('void main() {}', A)).toThrow(/not found/);
  });
});
