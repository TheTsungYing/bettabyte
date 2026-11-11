import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
  type FishDeformParams,
  injectFinBacklight,
  injectFishDeform,
  injectFishPallor,
} from './deform';

const A: FishDeformParams = {
  pivot: 0.4,
  pectoralHinge: { x: 0.06, y: -0.07, z: 0.08 },
  finRays: 21,
};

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

  it('moves the long fins with the ripple and the fin physics', () => {
    const source = injectFishDeform(THREE.ShaderLib.physical.vertexShader, A);
    for (const declaration of [
      'attribute vec4 aFin;',
      'attribute vec3 aFinSlope;',
      'attribute vec3 aAlongSlope;',
      'uniform vec4 uFinRipple;',
      'uniform vec3 uFinDrift;',
      'uniform float uFinBreath;',
      'attribute vec3 aFinRay;',
      // Three free nodes per control ray.
      'uniform vec4 uFinRays[ FISH_RAY_NODES ];',
      '#define FISH_RAY_NODES 63',
    ]) {
      expect(source).toContain(declaration);
    }
    // Defined before fishDeform, called for the long fins after the fold, before the spine bend.
    const motion = source.indexOf('fishFinMotion( p, n, w, aFin.w );');
    expect(source.indexOf('void fishFinMotion')).toBeLessThan(source.indexOf('void fishDeform'));
    expect(motion).toBeGreaterThan(source.indexOf('p.x -= FISH_FOLD_X * fold;'));
    expect(motion).toBeLessThan(source.indexOf('fishSpineAt( FISH_PIVOT - p.x'));
    // The physics' offsets come after the ripple, still in the rest pose.
    const physics = source.indexOf('fishFinPhysics( p, n, w );');
    expect(source.indexOf('void fishFinPhysics')).toBeLessThan(source.indexOf('void fishDeform'));
    expect(physics).toBeGreaterThan(motion);
    expect(physics).toBeLessThan(source.indexOf('fishSpineAt( FISH_PIVOT - p.x'));
  });

  it('rows the pectoral fins as a wave through the fan, the two sides half a beat apart', () => {
    const source = injectFishDeform(THREE.ShaderLib.physical.vertexShader, A);
    const beat = source.slice(source.indexOf('float beat ='), source.indexOf('float stroke ='));
    expect(beat).toContain('side * ( FISH_PEC_ALTERNATE');
    expect(beat).toContain('FISH_PEC_RAY_LAG * aFin.w');
    expect(beat).toContain('FISH_PEC_TIP_LAG * w');
    expect(source).toContain(`#define FISH_PEC_ALTERNATE ${(Math.PI / 2).toFixed(5)}`);
  });

  it('hooks the night pallor into the fragment shaders', () => {
    for (const lib of [THREE.ShaderLib.physical, THREE.ShaderLib.standard]) {
      const source = injectFishPallor(lib.fragmentShader);
      expect(source).toContain('uniform float uPallor;');
      expect(source.indexOf('fishPale')).toBeGreaterThan(source.indexOf('#include <map_fragment>'));
    }
  });

  it('hooks the light through the fins into the physical fragment shader, after the pallor', () => {
    const source = injectFinBacklight(injectFishPallor(THREE.ShaderLib.physical.fragmentShader));
    expect(source).toContain('uniform float uFinGlow;');
    expect(source.indexOf('finGlow *')).toBeGreaterThan(
      source.indexOf('#include <lights_fragment_begin>'),
    );
    // The names the glow relies on inside three's lighting code.
    expect(THREE.ShaderChunk.lights_fragment_begin).toContain('geometryNormal');
    expect(THREE.ShaderChunk.lights_fragment_begin).toContain('directionalLights[ i ]');
  });

  it('fails loudly if three renames the chunks it relies on', () => {
    expect(() => injectFishDeform('void main() {}', A)).toThrow(/not found/);
  });
});
