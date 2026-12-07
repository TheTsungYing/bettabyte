import * as THREE from 'three';
import type { ArtTuning } from './art-tuning';
import { type Lighting, TOP_LIGHT } from './lighting';
import { glslDrift, glslWave, loopTime } from './loop-time';
import { causticPattern, toBytes } from './patterns';
import { replaceOnce } from './shader';

const PATTERN_SIZE = 256;
const PATTERN_CELLS = 8;
/** Scenery, the same for every fish: not part of the seeded simulation. */
const PATTERN_SEED = 0xc0a5;

/** Read by every material that shows caustics; updated once per frame. */
export interface CausticUniforms {
  uCausticMap: { value: THREE.Texture };
  /** The pattern's clock, within one loop (loop-time.ts). */
  uCausticTime: { value: number };
  /** 0 turns the effect off. */
  uCausticStrength: { value: number };
  /** Linear working-space colour. */
  uCausticColor: { value: THREE.Color };
  /** Pattern tiles per sim unit. */
  uCausticScale: { value: number };
  /** Unit vector toward the light over the tank. */
  uCausticLight: { value: THREE.Vector3 };
  uCausticSurfaceY: { value: number };
}

export interface Caustics {
  readonly uniforms: CausticUniforms;
  /**
   * Adds caustic light to a built-in lit material's shaders. Call it from the material's
   * `onBeforeCompile`, alongside any other injection; `strength` scales it for that material.
   */
  inject(shader: THREE.WebGLProgramParametersWithUniforms, strength?: number): void;
  /**
   * Adds caustics to a material that already has its own shader code (the fish's swimming, the
   * plant's sway): runs after it, so the caustics land where the vertex really is.
   */
  addTo(material: THREE.Material, strength: number): void;
  update(timeSec: number, lighting: Readonly<Lighting>, art: Readonly<ArtTuning>): void;
  dispose(): void;
}

function createPatternTexture(): THREE.DataTexture {
  const texture = new THREE.DataTexture(
    toBytes(causticPattern(PATTERN_SIZE, PATTERN_CELLS, PATTERN_SEED)),
    PATTERN_SIZE,
    PATTERN_SIZE,
    THREE.RedFormat,
    THREE.UnsignedByteType,
  );
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  // The floor is seen at a slant; without it the far sand turns to mush.
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  return texture;
}

const VERTEX = /* glsl */ `
varying vec3 vCausticWorld;`;

export const CAUSTIC_GLSL = /* glsl */ `
uniform sampler2D uCausticMap;
uniform float uCausticTime;
uniform float uCausticStrength;
uniform vec3 uCausticColor;
uniform float uCausticScale;
uniform vec3 uCausticLight;
uniform float uCausticSurfaceY;
varying vec3 vCausticWorld;

// Light reaching this point left the surface up along the light; the pattern lives there. The
// network is bent by slow waves, so its lines writhe and swell instead of sliding; a fainter,
// larger copy drifting the other way breaks up the repetition. Every rate loops (loop-time.ts).
float causticAt( vec3 world, vec3 worldNormal ) {
  vec3 up = uCausticLight;
  vec2 p = ( world.xz + up.xz * ( ( uCausticSurfaceY - world.y ) / up.y ) ) * uCausticScale;
  float t = uCausticTime;
  vec2 bend = vec2(
    sin( p.y * 9.0 + t * ${glslWave(0.61)} ) + 0.5 * sin( p.x * 13.0 - t * ${glslWave(0.43)} ),
    sin( p.x * 8.0 - t * ${glslWave(0.53)} ) + 0.5 * sin( p.y * 12.0 + t * ${glslWave(0.37)} )
  ) * 0.018;
  float a = texture2D( uCausticMap, p + bend + vec2( ${glslDrift(0.011)}, ${glslDrift(0.006)} ) * t ).r;
  vec2 q = mat2( 0.8, -0.6, 0.6, 0.8 ) * p * 0.71 - bend * 0.7 + vec2( -${glslDrift(0.008)}, ${glslDrift(0.009)} ) * t;
  float b = texture2D( uCausticMap, q ).r;
  float c = a + 0.35 * b * b;
  // Broad patches of stronger and weaker light, so the floor is not evenly lit.
  c *= 0.65 + 0.35 * sin( world.x * 1.7 + t * ${glslWave(0.11)} ) * sin( world.z * 2.3 - t * ${glslWave(0.07)} );
  return c * smoothstep( 0.05, 0.6, dot( worldNormal, up ) );
}`;

export function createCaustics(surfaceY: number): Caustics {
  const light = new THREE.Vector3(TOP_LIGHT.x, TOP_LIGHT.y, TOP_LIGHT.z).normalize();
  const uniforms: CausticUniforms = {
    uCausticMap: { value: createPatternTexture() },
    uCausticTime: { value: 0 },
    uCausticStrength: { value: 0 },
    uCausticColor: { value: new THREE.Color() },
    uCausticScale: { value: 1 },
    uCausticLight: { value: light },
    uCausticSurfaceY: { value: surfaceY },
  };
  // The pattern's own clock: render time scaled by the speed slider, summed frame by frame so
  // moving the slider changes the pace without jumping the pattern. Kept within one loop.
  let phase = 0;
  let lastTimeSec = Number.NaN;

  return {
    uniforms,
    inject(shader, strength = 1) {
      Object.assign(shader.uniforms, uniforms);
      shader.vertexShader = replaceOnce(
        shader.vertexShader,
        '#include <common>',
        `#include <common>${VERTEX}`,
      );
      shader.vertexShader = replaceOnce(
        shader.vertexShader,
        '#include <project_vertex>',
        '#include <project_vertex>\nvCausticWorld = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;',
      );
      shader.fragmentShader = replaceOnce(
        shader.fragmentShader,
        '#include <common>',
        `#include <common>${CAUSTIC_GLSL}`,
      );
      shader.fragmentShader = replaceOnce(
        shader.fragmentShader,
        '#include <opaque_fragment>',
        `if ( uCausticStrength > 0.0 ) {
  vec3 causticNormal = inverseTransformDirection( normal, viewMatrix );
  float caustic = causticAt( vCausticWorld, causticNormal ) * uCausticStrength * ${strength.toFixed(3)};
  outgoingLight += diffuseColor.rgb * uCausticColor * caustic;
}
#include <opaque_fragment>`,
      );
    },
    addTo(material, strength) {
      const previous = material.onBeforeCompile.bind(material);
      const previousKey = material.customProgramCacheKey.bind(material);
      material.onBeforeCompile = (shader, renderer) => {
        previous(shader, renderer);
        this.inject(shader, strength);
      };
      material.customProgramCacheKey = () => `${previousKey()}-caustics-${strength.toFixed(3)}`;
    },
    update(timeSec, lighting, art) {
      const { caustics } = art;
      phase = Number.isNaN(lastTimeSec)
        ? loopTime(timeSec * caustics.speed)
        : loopTime(phase + (timeSec - lastTimeSec) * caustics.speed);
      lastTimeSec = timeSec;
      uniforms.uCausticTime.value = phase;
      uniforms.uCausticStrength.value = caustics.enabled ? caustics.strength * lighting.caustic : 0;
      const c = lighting.causticColor;
      uniforms.uCausticColor.value.setRGB(c.r, c.g, c.b, THREE.SRGBColorSpace);
      uniforms.uCausticScale.value = caustics.scale / PATTERN_CELLS;
    },
    dispose() {
      uniforms.uCausticMap.value.dispose();
    },
  };
}
