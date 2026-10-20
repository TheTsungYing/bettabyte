import type * as THREE from 'three';
import { replaceOnce } from '../shader';
import type { FishAppearance } from './appearance';
import { pectoralHinge } from './geometry';

/** Shared by every fish material; the renderer writes them once per frame. */
export interface FishUniforms {
  /** Tail-beat phase, radians in [0, 2PI). */
  uTailPhase: { value: number };
  /** Body wave amplitude, 0-1. */
  uTailAmp: { value: number };
  /** Spine curvature from turning (1/BL); positive bends toward -z, the fish's left. */
  uBend: { value: number };
  uFinPhase: { value: number };
  uFinFlutter: { value: number };
  /** 0-1: how far the long fins are swept back by speed. */
  uFold: { value: number };
}

export function createFishUniforms(): FishUniforms {
  return {
    uTailPhase: { value: 0 },
    uTailAmp: { value: 0 },
    uBend: { value: 0 },
    uFinPhase: { value: 0 },
    uFinFlutter: { value: 0 },
    uFold: { value: 0 },
  };
}

/** Body wave shape: envelope a0 + a2 * u^2 (BL), 0.8 wavelengths per body length. */
const WAVE_A0 = 0.015;
const WAVE_A2 = 0.105;
const WAVE_K = 2 * Math.PI * 0.8;
/** Phase delay (rad) at a fin's rim: fins follow the body a little late. */
const FIN_LAG = 1.3;
const FOLD_Y = 0.35;
const FOLD_X = 0.12;
/** Pectoral flutter swing (rad) at full flutter. */
const PEC_SWING = 0.55;

const glslFloat = (value: number) => value.toFixed(5);

function declarations(appearance: FishAppearance): string {
  const hinge = pectoralHinge(appearance);
  return /* glsl */ `
#define FISH_PIVOT ${glslFloat(appearance.pivot)}
#define FISH_WAVE_A0 ${glslFloat(WAVE_A0)}
#define FISH_WAVE_A2 ${glslFloat(WAVE_A2)}
#define FISH_WAVE_K ${glslFloat(WAVE_K)}
#define FISH_FIN_LAG ${glslFloat(FIN_LAG)}
#define FISH_FOLD_Y ${glslFloat(FOLD_Y)}
#define FISH_FOLD_X ${glslFloat(FOLD_X)}
#define FISH_PEC_X ${glslFloat(hinge.x)}
#define FISH_PEC_Y ${glslFloat(hinge.y)}
#define FISH_PEC_Z ${glslFloat(hinge.z)}
#define FISH_PEC_SWING ${glslFloat(PEC_SWING)}

uniform float uTailPhase;
uniform float uTailAmp;
uniform float uBend;
uniform float uFinPhase;
uniform float uFinFlutter;
uniform float uFold;
attribute vec3 aFin;

// Sideways offset of the spine (x) and its slope dz/dx (y) at body coordinate u.
vec2 fishSpine( float u, float phase ) {
  float uc = clamp( u, 0.0, 1.0 );
  float env = FISH_WAVE_A0 + FISH_WAVE_A2 * uc * uc;
  float dEnv = 2.0 * FISH_WAVE_A2 * uc;
  float arg = phase - FISH_WAVE_K * uc;
  float s = sin( arg );
  float c = cos( arg );
  float x = FISH_PIVOT - uc;
  // Travelling wave plus a C-shaped bend around the pivot while turning.
  float z = uTailAmp * env * s - 0.5 * uBend * x * x;
  float slope = -uTailAmp * ( dEnv * s - FISH_WAVE_K * env * c ) - uBend * x;
  // Past the peduncle the caudal fin carries on along the spine's tangent.
  z -= slope * max( u - 1.0, 0.0 );
  return vec2( z, slope );
}

// aFin = ( distance from the fin base 0-1, part kind, side -1/+1 ).
void fishDeform( inout vec3 p, inout vec3 n ) {
  float w = aFin.x;
  float kind = aFin.y;
  float side = aFin.z;
  if ( kind > 1.5 && kind < 2.5 ) {
    // Pectoral flutter: swing about a vertical hinge where the fin meets the body.
    vec3 hinge = vec3( FISH_PEC_X, FISH_PEC_Y, FISH_PEC_Z * side );
    float swing = side * uFinFlutter * FISH_PEC_SWING * sin( uFinPhase - 1.2 * w + 0.4 * side );
    float cs = cos( swing );
    float ss = sin( swing );
    vec3 r = p - hinge;
    p = hinge + vec3( cs * r.x - ss * r.z, r.y, ss * r.x + cs * r.z );
    n = vec3( cs * n.x - ss * n.z, n.y, ss * n.x + cs * n.z );
  } else if ( kind > 0.5 ) {
    float fold = uFold * w;
    p.y *= 1.0 - FISH_FOLD_Y * fold;
    p.x -= FISH_FOLD_X * fold;
  }
  float lag = kind > 0.5 ? FISH_FIN_LAG * w : 0.0;
  vec2 spine = fishSpine( FISH_PIVOT - p.x, uTailPhase - lag );
  float angle = atan( spine.y );
  float ca = cos( angle );
  float sa = sin( angle );
  p = vec3( p.x - p.z * sa, p.y, spine.x + p.z * ca );
  n = vec3( ca * n.x - sa * n.z, n.y, sa * n.x + ca * n.z );
}
`;
}

/** Adds the swimming deformation to a built-in material's vertex shader source. */
export function injectFishDeform(vertexShader: string, appearance: FishAppearance): string {
  let source = replaceOnce(
    vertexShader,
    '#include <common>',
    `#include <common>\n${declarations(appearance)}`,
  );
  source = replaceOnce(
    source,
    '#include <beginnormal_vertex>',
    '#include <beginnormal_vertex>\nvec3 fishPosition = vec3( position );\nfishDeform( fishPosition, objectNormal );',
  );
  return replaceOnce(
    source,
    '#include <begin_vertex>',
    '#include <begin_vertex>\ntransformed = fishPosition;',
  );
}

/** Makes `material` swim: shared uniforms, injected vertex code. */
export function applyFishDeform(
  material: THREE.Material,
  uniforms: FishUniforms,
  appearance: FishAppearance,
): void {
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = injectFishDeform(shader.vertexShader, appearance);
  };
  // Every fish material injects the same code, so one cache key is enough.
  material.customProgramCacheKey = () => 'bettabyte-fish-deform';
}
