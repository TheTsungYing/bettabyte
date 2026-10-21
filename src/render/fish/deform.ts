import type * as THREE from 'three';
import { replaceOnce } from '../shader';
import { createSpineBuffer, SPINE_JOINTS } from './spine';

/** What the deform shader needs to know about the model. */
export interface FishDeformParams {
  /** Body coordinate u of the model origin: u = pivot - x (see model.ts). */
  readonly pivot: number;
  /** Where the +z pectoral fin hinges; the other mirrors it. */
  readonly pectoralHinge: THREE.Vector3Like;
}

/** Shared by every fish material; the renderer writes them once per frame. */
export interface FishUniforms {
  /** Body joints, see `computeSpine`. */
  uSpine: { value: Float32Array };
  /** The same joints a moment later in time: where the rims of the fins are. */
  uSpineFin: { value: Float32Array };
  uFinPhase: { value: number };
  uFinFlutter: { value: number };
  /** 0-1: how far the long fins are swept back by speed. */
  uFold: { value: number };
  /** 0-1: night pallor of a sleeping betta (washed-out colour). */
  uPallor: { value: number };
}

export function createFishUniforms(): FishUniforms {
  return {
    uSpine: { value: createSpineBuffer() },
    uSpineFin: { value: createSpineBuffer() },
    uFinPhase: { value: 0 },
    uFinFlutter: { value: 0 },
    uFold: { value: 0 },
    uPallor: { value: 0 },
  };
}

const FOLD_Y = 0.35;
const FOLD_X = 0.12;
/** Pectoral flutter swing (rad) at full flutter. */
const PEC_SWING = 0.55;

const glslFloat = (value: number) => value.toFixed(5);

function declarations(params: FishDeformParams): string {
  const hinge = params.pectoralHinge;
  return /* glsl */ `
#define FISH_PIVOT ${glslFloat(params.pivot)}
#define FISH_JOINTS ${SPINE_JOINTS}
#define FISH_FOLD_Y ${glslFloat(FOLD_Y)}
#define FISH_FOLD_X ${glslFloat(FOLD_X)}
#define FISH_PEC_X ${glslFloat(hinge.x)}
#define FISH_PEC_Y ${glslFloat(hinge.y)}
#define FISH_PEC_Z ${glslFloat(hinge.z)}
#define FISH_PEC_SWING ${glslFloat(PEC_SWING)}

uniform vec4 uSpine[ FISH_JOINTS + 1 ];
uniform vec4 uSpineFin[ FISH_JOINTS + 1 ];
uniform float uFinPhase;
uniform float uFinFlutter;
uniform float uFold;
attribute vec3 aFin;

// Point (model x, z) and heading of the spine at body coordinate u; finMix blends toward the
// delayed fin spine. Past either end the spine carries straight on along its last heading.
void fishSpineAt( float u, float finMix, out vec2 point, out float angle ) {
  float x = clamp( u, 0.0, 1.0 ) * float( FISH_JOINTS );
  int i = int( min( floor( x ), float( FISH_JOINTS - 1 ) ) );
  float t = x - float( i );
  vec4 a = mix( uSpine[ i ], uSpineFin[ i ], finMix );
  vec4 b = mix( uSpine[ i + 1 ], uSpineFin[ i + 1 ], finMix );
  float seg = 1.0 / float( FISH_JOINTS );
  vec2 ta = vec2( -cos( a.z ), sin( a.z ) ) * seg;
  vec2 tb = vec2( -cos( b.z ), sin( b.z ) ) * seg;
  float t2 = t * t;
  float t3 = t2 * t;
  point = ( 2.0 * t3 - 3.0 * t2 + 1.0 ) * a.xy + ( t3 - 2.0 * t2 + t ) * ta
    + ( -2.0 * t3 + 3.0 * t2 ) * b.xy + ( t3 - t2 ) * tb;
  angle = mix( a.z, b.z, t );
  float beyond = max( u - 1.0, 0.0 ) + min( u, 0.0 );
  point += vec2( -cos( angle ), sin( angle ) ) * beyond;
}

// aFin = ( distance from the fin base 0-1, part kind, side -1/+1 ). Kinds as FinKind in
// model.ts; the gill parts (4, 5) ride with the body like kind 0.
void fishDeform( inout vec3 p, inout vec3 n ) {
  float w = aFin.x;
  float kind = aFin.y;
  float side = aFin.z;
  bool fin = kind > 0.5 && kind < 3.5;
  if ( kind > 1.5 && kind < 2.5 ) {
    // Pectoral flutter: swing about a vertical hinge where the fin meets the body.
    vec3 hinge = vec3( FISH_PEC_X, FISH_PEC_Y, FISH_PEC_Z * side );
    float swing = side * uFinFlutter * FISH_PEC_SWING * sin( uFinPhase - 1.2 * w + 0.4 * side );
    float cs = cos( swing );
    float ss = sin( swing );
    vec3 r = p - hinge;
    p = hinge + vec3( cs * r.x - ss * r.z, r.y, ss * r.x + cs * r.z );
    n = vec3( cs * n.x - ss * n.z, n.y, ss * n.x + cs * n.z );
  } else if ( fin ) {
    float fold = uFold * w;
    p.y *= 1.0 - FISH_FOLD_Y * fold;
    p.x -= FISH_FOLD_X * fold;
  }
  vec2 spine;
  float angle;
  fishSpineAt( FISH_PIVOT - p.x, fin ? w : 0.0, spine, angle );
  float c = cos( angle );
  float s = sin( angle );
  // Rotate the cross-section with the spine (a yaw about +y), so the body never stretches.
  p = vec3( spine.x + p.z * s, p.y, spine.y + p.z * c );
  n = vec3( c * n.x + s * n.z, n.y, -s * n.x + c * n.z );
}
`;
}

/** Adds the swimming deformation to a built-in material's vertex shader source. */
export function injectFishDeform(vertexShader: string, params: FishDeformParams): string {
  let source = replaceOnce(
    vertexShader,
    '#include <common>',
    `#include <common>\n${declarations(params)}`,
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

/**
 * Bettas pale at night: colour drains toward a lighter grey. Applied to the base colour, so
 * lighting and the metallic sheen still work on top.
 */
export function injectFishPallor(fragmentShader: string): string {
  const source = replaceOnce(
    fragmentShader,
    '#include <common>',
    `#include <common>
uniform float uPallor;`,
  );
  return replaceOnce(
    source,
    '#include <map_fragment>',
    `#include <map_fragment>
{
  float fishLuma = dot( diffuseColor.rgb, vec3( 0.2126, 0.7152, 0.0722 ) );
  vec3 fishPale = vec3( fishLuma ) * 1.15 + 0.03;
  diffuseColor.rgb = mix( diffuseColor.rgb, fishPale, uPallor * 0.45 );
}`,
  );
}

/** Makes `material` swim: shared uniforms, injected vertex code. */
export function applyFishDeform(
  material: THREE.Material,
  uniforms: FishUniforms,
  params: FishDeformParams,
): void {
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = injectFishDeform(shader.vertexShader, params);
    shader.fragmentShader = injectFishPallor(shader.fragmentShader);
  };
  // Every fish material injects the same code, so one cache key is enough.
  material.customProgramCacheKey = () => 'bettabyte-fish-deform';
}
