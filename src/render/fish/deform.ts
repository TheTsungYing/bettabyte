import * as THREE from 'three';
import { replaceOnce } from '../shader';
import { RAY_FREE_NODES } from './fin-physics';
import { createSpineBuffer, SPINE_JOINTS } from './spine';

/** What the deform shader needs to know about the model. */
export interface FishDeformParams {
  /** Body coordinate u of the model origin: u = pivot - x (see model.ts). */
  readonly pivot: number;
  /** Where the +z pectoral fin hinges; the other mirrors it. */
  readonly pectoralHinge: THREE.Vector3Like;
  /** How many control rays the fin physics moves (see fin-physics.ts). */
  readonly finRays: number;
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
  /**
   * Ripple across the long fins' membranes: rim amplitude per BL of free fin length, then the
   * phases (rad) of its two waves across the membrane and of the sway in its plane.
   */
  uFinRipple: { value: THREE.Vector4 };
  /** Slow phases (rad) that vary the ripple's strength and the fins' spread, so it never repeats. */
  uFinDrift: { value: THREE.Vector3 };
  /** How far (in uFold units) the long fins slowly open and close. */
  uFinBreath: { value: number };
  /** The fin physics' node offsets from rest, RAY_FREE_NODES per control ray (xyz). */
  uFinRays: { value: Float32Array };
  /** 0-1: night pallor of a sleeping betta (washed-out colour). */
  uPallor: { value: number };
  /** Share of a light from behind that shines through the fin membranes. */
  uFinGlow: { value: number };
}

export function createFishUniforms(finRays: number): FishUniforms {
  return {
    uSpine: { value: createSpineBuffer() },
    uSpineFin: { value: createSpineBuffer() },
    uFinPhase: { value: 0 },
    uFinFlutter: { value: 0 },
    uFold: { value: 0 },
    uFinRipple: { value: new THREE.Vector4() },
    uFinDrift: { value: new THREE.Vector3() },
    uFinBreath: { value: 0 },
    uFinRays: { value: new Float32Array(Math.max(finRays, 1) * RAY_FREE_NODES * 4) },
    uPallor: { value: 0 },
    uFinGlow: { value: 0 },
  };
}

const FOLD_Y = 0.35;
const FOLD_X = 0.12;
/** Pectoral paddling: fore-and-aft swing (rad) at full flutter... */
const PEC_SWING = 0.5;
/** ...and the rise and fall (rad) a quarter beat ahead of it, so the rim rows round a loop. */
const PEC_LIFT = 0.22;
/**
 * The stroke runs through the fan as a wave: the trailing ray is this far (rad) behind the
 * leading one, and the rim this far behind the root, so the paddle cups the water and then
 * feathers instead of swinging as a flat plate.
 */
const PEC_RAY_LAG = 1.7;
const PEC_TIP_LAG = 1.2;
/** Share of the second harmonic: the push back is quicker than the reach forward. */
const PEC_SKEW = 0.25;
/**
 * The two fins row half a beat apart, as a hovering betta's do; the gap wanders by this much
 * (rad) either way, slowly, so they never look geared together.
 */
const PEC_ALTERNATE = Math.PI / 2;
const PEC_WANDER = 0.6;
/**
 * The ripple's two waves, in waves per fin: root to rim, and along the whole rim. The first runs
 * out and back along the rim, the second, weaker one out and forward, so the pattern never
 * repeats exactly.
 */
const RIPPLE_WAVES_OUT = [0.8, 0.6] as const;
const RIPPLE_WAVES_ALONG = [2, -1.3] as const;
const RIPPLE_FIRST_SHARE = 0.65;
/** The rim also breathes in and out in its own plane, this much of the ripple, so it shows side-on. */
const RIPPLE_IN_PLANE = 0.5;
/**
 * The rays also sway across the fin, in its plane, this much of the ripple: they bend into
 * travelling S-curves, which is what a side-on camera sees of silk in a current.
 */
const SWAY = 0.5;
const SWAY_WAVES_OUT = 0.7;
/**
 * However they swing, the fins never reach further forward than this (model x, about the gill
 * covers). They ease into it over the last this much (BL), so a sharp turn bends them back
 * smoothly instead of creasing. A fin part that starts further forward (the pelvics hang below
 * the throat) eases from where it starts.
 */
const HEAD_PLANE = 0.1;
const HEAD_PLANE_SOFT = 0.15;
/** The fin physics tilts a membrane's normal by at most this slope (0.8: about 39 degrees). */
const MAX_TILT = 0.8;
/** No fin moves as if it were longer than this (BL), however its rays are spaced. */
const MAX_FREE_LENGTH = 1;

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
#define FISH_PEC_LIFT ${glslFloat(PEC_LIFT)}
#define FISH_PEC_RAY_LAG ${glslFloat(PEC_RAY_LAG)}
#define FISH_PEC_TIP_LAG ${glslFloat(PEC_TIP_LAG)}
#define FISH_PEC_SKEW ${glslFloat(PEC_SKEW)}
#define FISH_PEC_ALTERNATE ${glslFloat(PEC_ALTERNATE)}
#define FISH_PEC_WANDER ${glslFloat(PEC_WANDER)}
#define FISH_RIPPLE_OUT_1 ${glslFloat(Math.PI * 2 * RIPPLE_WAVES_OUT[0])}
#define FISH_RIPPLE_OUT_2 ${glslFloat(Math.PI * 2 * RIPPLE_WAVES_OUT[1])}
#define FISH_RIPPLE_ALONG_1 ${glslFloat(Math.PI * 2 * RIPPLE_WAVES_ALONG[0])}
#define FISH_RIPPLE_ALONG_2 ${glslFloat(Math.PI * 2 * RIPPLE_WAVES_ALONG[1])}
#define FISH_RIPPLE_SHARE ${glslFloat(RIPPLE_FIRST_SHARE)}
#define FISH_RIPPLE_IN_PLANE ${glslFloat(RIPPLE_IN_PLANE)}
#define FISH_MAX_FREE_LENGTH ${glslFloat(MAX_FREE_LENGTH)}
#define FISH_SWAY ${glslFloat(SWAY)}
#define FISH_SWAY_OUT ${glslFloat(Math.PI * 2 * SWAY_WAVES_OUT)}
#define FISH_HEAD_PLANE ${glslFloat(HEAD_PLANE)}
#define FISH_HEAD_PLANE_SOFT ${glslFloat(HEAD_PLANE_SOFT)}
#define FISH_MAX_TILT ${glslFloat(MAX_TILT)}
#define FISH_RAY_NODES ${Math.max(params.finRays, 1) * RAY_FREE_NODES}

uniform vec4 uSpine[ FISH_JOINTS + 1 ];
uniform vec4 uSpineFin[ FISH_JOINTS + 1 ];
uniform float uFinPhase;
uniform float uFinFlutter;
uniform float uFold;
uniform vec4 uFinRipple;
uniform vec3 uFinDrift;
uniform float uFinBreath;
uniform vec4 uFinRays[ FISH_RAY_NODES ];
attribute vec4 aFin;
attribute vec3 aFinSlope;
attribute vec3 aAlongSlope;
attribute vec3 aFinRay;

// Secondary motion of a long fin, in the rest pose: the ripple across the membrane and the
// rays' sway in its plane. Both grow with the square of w, so the root stays on the
// body, and scale with the fin's free length there (1 / |grad w|): long rays sway, short ones
// barely. The normal tilts by the slope of the displacement across the membrane, so the sheen
// moves.
void fishFinMotion( inout vec3 p, inout vec3 n, float w, float along ) {
  float slope = length( aFinSlope );
  if ( slope < 1e-4 ) return;
  vec3 outward = aFinSlope / slope;
  vec3 across = aAlongSlope / max( length( aAlongSlope ), 1e-4 );
  float reach = min( 1.0 / slope, FISH_MAX_FREE_LENGTH );
  float w2 = w * w;
  // Strength drifts along the rim and in time: some stretches move more, then settle.
  float gust = 0.6 + 0.25 * sin( uFinDrift.x + 5.0 * along ) + 0.15 * sin( uFinDrift.y - 3.0 * along );

  float a1 = FISH_RIPPLE_OUT_1 * w + FISH_RIPPLE_ALONG_1 * along - uFinRipple.y;
  float a2 = FISH_RIPPLE_OUT_2 * w + FISH_RIPPLE_ALONG_2 * along - uFinRipple.z;
  float wave = FISH_RIPPLE_SHARE * sin( a1 ) + ( 1.0 - FISH_RIPPLE_SHARE ) * sin( a2 );
  vec3 waveSlope = FISH_RIPPLE_SHARE * cos( a1 )
      * ( FISH_RIPPLE_OUT_1 * aFinSlope + FISH_RIPPLE_ALONG_1 * aAlongSlope )
    + ( 1.0 - FISH_RIPPLE_SHARE ) * cos( a2 )
      * ( FISH_RIPPLE_OUT_2 * aFinSlope + FISH_RIPPLE_ALONG_2 * aAlongSlope );
  float ripple = uFinRipple.x * reach * gust;
  float sway = FISH_SWAY * ripple * w2 * sin( FISH_SWAY_OUT * w + 2.5 * along - uFinRipple.w );

  // Height off the membrane is ripple * w2 * wave; its slope tilts the normal.
  vec3 heightSlope = ripple * ( w2 * waveSlope + 2.0 * w * wave * aFinSlope );
  p += n * ( ripple * w2 * wave )
    + outward * ( FISH_RIPPLE_IN_PLANE * ripple * w2 * cos( a1 ) )
    + across * sway;
  n = normalize( n - heightSlope );
}

// One control ray's offset at s = 0 (root) to 3 (rim), through its nodes at s = 1, 2, 3 (a
// cubic: smooth along the ray), and the offset's rate per unit of fin weight w.
vec3 fishRayOffset( int ray, float s, out vec3 slope ) {
  vec3 p1 = uFinRays[ ray * 3 ].xyz;
  vec3 p2 = uFinRays[ ray * 3 + 1 ].xyz;
  vec3 p3 = uFinRays[ ray * 3 + 2 ].xyz;
  float l1 = 0.5 * s * ( s - 2.0 ) * ( s - 3.0 );
  float l2 = -0.5 * s * ( s - 1.0 ) * ( s - 3.0 );
  float l3 = s * ( s - 1.0 ) * ( s - 2.0 ) / 6.0;
  float d1 = 0.5 * ( ( 3.0 * s - 10.0 ) * s + 6.0 );
  float d2 = -0.5 * ( ( 3.0 * s - 8.0 ) * s + 3.0 );
  float d3 = ( ( 3.0 * s - 6.0 ) * s + 2.0 ) / 6.0;
  slope = 3.0 * ( d1 * p1 + d2 * p2 + d3 * p3 );
  return l1 * p1 + l2 * p2 + l3 * p3;
}

// The fin physics (fin-physics.ts): blends the two control rays either side of the vertex.
// Roots stay put (no offset at w = 0); the normal tilts by the offset's slope off the membrane.
void fishFinPhysics( inout vec3 p, inout vec3 n, float w ) {
  if ( aFinRay.y < 0.0 ) return;
  float i = min( floor( aFinRay.x ), aFinRay.y - 1.0 );
  float t = clamp( aFinRay.x - i, 0.0, 1.0 );
  float s = 3.0 * clamp( w, 0.0, 1.0 );
  vec3 slopeA;
  vec3 slopeB;
  vec3 a = fishRayOffset( int( i ), s, slopeA );
  vec3 b = fishRayOffset( int( i ) + 1, s, slopeB );
  vec3 offset = mix( a, b, t );
  vec3 heightSlope = dot( n, mix( slopeA, slopeB, t ) ) * aFinSlope
    + dot( n, b - a ) * aFinRay.z * aAlongSlope;
  // A swung-out fin turns its sheen, but never so far that a strip of it goes dark.
  heightSlope *= min( 1.0, FISH_MAX_TILT / max( length( heightSlope ), 1e-4 ) );
  p += offset;
  n = normalize( n - heightSlope );
}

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

// aFin = ( distance from the fin base 0-1, part kind, side -1/+1, position along the rim 0-1 ).
// Kinds as FinKind in model.ts; the gill parts (4, 5) ride with the body like kind 0.
void fishDeform( inout vec3 p, inout vec3 n ) {
  float w = aFin.x;
  float kind = aFin.y;
  float side = aFin.z;
  bool fin = kind > 0.5 && kind < 3.5;
  if ( kind > 1.5 && kind < 2.5 ) {
    // Pectoral paddling, about the hinge where the fin meets the body: a fore-and-aft swing
    // about the vertical, and a smaller rise and fall about the body's long axis.
    vec3 hinge = vec3( FISH_PEC_X, FISH_PEC_Y, FISH_PEC_Z * side );
    float beat = uFinPhase + side * ( FISH_PEC_ALTERNATE + FISH_PEC_WANDER * sin( uFinDrift.x ) )
      - FISH_PEC_RAY_LAG * aFin.w - FISH_PEC_TIP_LAG * w;
    float stroke = ( sin( beat ) + FISH_PEC_SKEW * sin( 2.0 * beat ) ) / ( 1.0 + FISH_PEC_SKEW );
    float swing = side * uFinFlutter * FISH_PEC_SWING * stroke;
    float lift = side * uFinFlutter * FISH_PEC_LIFT * cos( beat );
    float cs = cos( swing );
    float ss = sin( swing );
    vec3 r = p - hinge;
    r = vec3( cs * r.x - ss * r.z, r.y, ss * r.x + cs * r.z );
    n = vec3( cs * n.x - ss * n.z, n.y, ss * n.x + cs * n.z );
    float cl = cos( lift );
    float sl = sin( lift );
    p = hinge + vec3( r.x, cl * r.y - sl * r.z, sl * r.y + cl * r.z );
    n = vec3( n.x, cl * n.y - sl * n.z, sl * n.y + cl * n.z );
  } else if ( fin ) {
    // Each long fin slowly opens and closes on its own: top and bottom, front and back differ.
    float breath = uFinBreath * sin( uFinDrift.z + 2.0 * aFin.w + 1.7 * sign( p.y ) );
    float fold = clamp( uFold + breath, 0.0, 1.0 ) * w;
    p.y *= 1.0 - FISH_FOLD_Y * fold;
    p.x -= FISH_FOLD_X * fold;
    fishFinMotion( p, n, w, aFin.w );
    fishFinPhysics( p, n, w );
  }
  vec2 spine;
  float angle;
  fishSpineAt( FISH_PIVOT - p.x, fin ? w : 0.0, spine, angle );
  float c = cos( angle );
  float s = sin( angle );
  // Rotate the cross-section with the spine (a yaw about +y), so the body never stretches.
  p = vec3( spine.x + p.z * s, p.y, spine.y + p.z * c );
  if ( fin ) {
    float ease = max( position.x, FISH_HEAD_PLANE - FISH_HEAD_PLANE_SOFT );
    float over = max( p.x - ease, 0.0 );
    p.x = min( p.x, ease ) + FISH_HEAD_PLANE_SOFT * ( 1.0 - exp( -over / FISH_HEAD_PLANE_SOFT ) );
  }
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

/**
 * Light shining through a fin from behind: each directional light also lights the side facing
 * away from it. A membrane seen against the light glows; with plain shading its lit side faces
 * away from the camera and it only shows a grazing glint. The rays are darker in the map, so
 * they stay darker in the glow. Same stand-in for transmission as the leaves (decor.ts).
 */
export function injectFinBacklight(fragmentShader: string): string {
  const source = replaceOnce(
    fragmentShader,
    '#include <common>',
    '#include <common>\nuniform float uFinGlow;',
  );
  return replaceOnce(
    source,
    '#include <lights_fragment_begin>',
    /* glsl */ `#include <lights_fragment_begin>
#if NUM_DIR_LIGHTS > 0
{
  // A Lambert lobe like directDiffuse's own (1/pi).
  vec3 finGlow = uFinGlow * RECIPROCAL_PI * diffuseColor.rgb;
  #pragma unroll_loop_start
  for ( int i = 0; i < NUM_DIR_LIGHTS; i ++ ) {
    reflectedLight.directDiffuse += finGlow * directionalLights[ i ].color * saturate( - dot( geometryNormal, directionalLights[ i ].direction ) );
  }
  #pragma unroll_loop_end
}
#endif`,
  );
}

/**
 * Makes `material` swim: shared uniforms, injected vertex code. `membrane` marks the fins' thin
 * material, which also lets light through from behind.
 */
export function applyFishDeform(
  material: THREE.Material,
  uniforms: FishUniforms,
  params: FishDeformParams,
  membrane = false,
): void {
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = injectFishDeform(shader.vertexShader, params);
    shader.fragmentShader = injectFishPallor(shader.fragmentShader);
    if (membrane) shader.fragmentShader = injectFinBacklight(shader.fragmentShader);
  };
  // Every fish material of a kind injects the same code, so one cache key per kind is enough.
  material.customProgramCacheKey = () =>
    membrane ? 'bettabyte-fish-membrane' : 'bettabyte-fish-deform';
}
