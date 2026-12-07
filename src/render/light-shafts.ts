import * as THREE from 'three';
import type { TankBounds } from '../sim/world';
import type { ArtTuning } from './art-tuning';
import type { Lighting } from './lighting';
import { glslWave, loopTime } from './loop-time';

/**
 * Faint beams slanting down from the surface (the owner's Q6): a few camera-facing ribbons,
 * added onto whatever is behind them. No post-processing (ADR 0004); they only cost the pixels
 * they cover, and are hidden outright when there is no light for them (night).
 */

/**
 * The beams, as fractions of the tank: top x (of the half width) and z (of the half depth),
 * width at the surface (sim units), and a seed that desynchronises their sway and flicker.
 * They keep to the right three quarters of the screen, away from the desktop icons.
 */
const SHAFTS = [
  { x: 0.08, z: -0.45, width: 0.15, seed: 0.13 },
  { x: 0.36, z: 0.15, width: 0.24, seed: 0.57 },
  { x: 0.62, z: -0.6, width: 0.12, seed: 0.91 },
  { x: 0.88, z: 0.05, width: 0.2, seed: 0.33 },
] as const;
export const SHAFT_COUNT = SHAFTS.length;
/** Down and to the left, a little away from the glass: light from the upper right. */
const DIRECTION = new THREE.Vector3(-0.38, -1, -0.12).normalize();
/** How many widths either side of the axis a ribbon reaches; the glow is gone by then. */
const RIBBON_HALF = 2.2;
/** Peak brightness added at full strength, on the 0-1 screen scale. */
const PEAK = 0.085;

/** Shared with anything that wants to know how much beam light is at a point (the specks). */
export interface ShaftUniforms {
  /** Per beam: top x, top z, width at the top, seed. */
  uShafts: { value: THREE.Vector4[] };
  uShaftDir: { value: THREE.Vector3 };
  /** Length (sim units) from the surface to the sand along the beams. */
  uShaftLength: { value: number };
  uShaftSurfaceY: { value: number };
  /** Render time wrapped into one loop (loop-time.ts); every rate using it loops too. */
  uShaftTime: { value: number };
  /** 0 when there are no beams. */
  uShaftStrength: { value: number };
}

/**
 * GLSL shared by the ribbons and by anything lit by them: where beam `i` crosses depth `along`
 * (0 at the surface, 1 at the sand), how wide it is there, and how bright it is overall.
 */
export const SHAFT_GLSL = /* glsl */ `
uniform vec4 uShafts[ ${SHAFT_COUNT} ];
uniform vec3 uShaftDir;
uniform float uShaftLength;
uniform float uShaftSurfaceY;
uniform float uShaftTime;
uniform float uShaftStrength;

vec3 shaftTop( vec4 s ) {
  // The beams wander slowly, as the ripples above them move.
  return vec3( s.x + 0.05 * sin( uShaftTime * ${glslWave(0.13)} + s.w * 6.3 ), uShaftSurfaceY, s.y );
}
float shaftWidth( vec4 s, float along ) {
  return s.z * ( 1.0 + 0.7 * along );
}
float shaftFade( float along ) {
  return smoothstep( 0.0, 0.07, along ) * ( 1.0 - smoothstep( 0.45, 1.0, along ) ) * exp( -0.8 * along );
}
float shaftFlicker( vec4 s ) {
  return 0.75 + 0.25 * sin( uShaftTime * ${glslWave(0.41)} + s.w * 17.0 ) * sin( uShaftTime * ${glslWave(0.17)} + s.w * 5.0 );
}
// Beam light (0 to about 1) at a point in the water, summed over the beams.
float shaftLight( vec3 p ) {
  float light = 0.0;
  for ( int i = 0; i < ${SHAFT_COUNT}; i++ ) {
    vec4 s = uShafts[ i ];
    vec3 rel = p - shaftTop( s );
    float t = dot( rel, uShaftDir );
    float along = t / uShaftLength;
    float d = length( rel - uShaftDir * t ) / shaftWidth( s, clamp( along, 0.0, 1.0 ) );
    light += exp( -1.4 * d * d ) * shaftFade( along ) * shaftFlicker( s );
  }
  return light * uShaftStrength;
}`;

const VERTEX = /* glsl */ `
${SHAFT_GLSL}
attribute vec3 aShaft;
varying vec2 vShaft;
varying float vSeed;
varying float vDepth;
void main() {
  vec4 s = uShafts[ int( aShaft.x + 0.5 ) ];
  float along = aShaft.y;
  vec3 axis = shaftTop( s ) + uShaftDir * along * uShaftLength;
  // Turn the ribbon about its axis to face the camera, so it reads as a soft column.
  vec3 side = normalize( cross( uShaftDir, cameraPosition - axis ) );
  vec3 world = axis + side * aShaft.z * ${RIBBON_HALF.toFixed(2)} * shaftWidth( s, along );
  vShaft = vec2( along, aShaft.z * ${RIBBON_HALF.toFixed(2)} );
  vSeed = s.w;
  vec4 view = viewMatrix * vec4( world, 1.0 );
  vDepth = -view.z;
  gl_Position = projectionMatrix * view;
}`;

export const SHAFT_FRAGMENT = /* glsl */ `
${SHAFT_GLSL}
uniform vec3 uShaftColor;
uniform float fogNear;
uniform float fogFar;
varying vec2 vShaft;
varying float vSeed;
varying float vDepth;
void main() {
  vec4 s = vec4( 0.0, 0.0, 0.0, vSeed );
  float across = vShaft.y;
  // Soft core with faint streaks running down the beam.
  float glow = exp( -1.4 * across * across ) * ( 0.8 + 0.2 * sin( across * 5.0 + vSeed * 11.0 + uShaftTime * ${glslWave(0.21)} ) );
  float light = glow * shaftFade( vShaft.x ) * shaftFlicker( s ) * uShaftStrength * ${PEAK.toFixed(3)};
  // Beams further back sink into the water like everything else.
  light *= 1.0 - smoothstep( fogNear, fogFar, vDepth );
  // Dither, so the faint gradient does not band in 8 bits.
  float noise = fract( 52.9829189 * fract( dot( gl_FragCoord.xy, vec2( 0.06711056, 0.00583715 ) ) ) );
  gl_FragColor = vec4( uShaftColor * light + ( noise - 0.5 ) / 255.0 * step( 0.001, light ), 1.0 );
}`;

export interface LightShafts {
  readonly mesh: THREE.Mesh;
  readonly uniforms: ShaftUniforms;
  update(timeSec: number, lighting: Readonly<Lighting>, art: Readonly<ArtTuning>): void;
  dispose(): void;
}

function ribbonGeometry(): THREE.BufferGeometry {
  const shaft: number[] = [];
  const indices: number[] = [];
  for (let i = 0; i < SHAFT_COUNT; i++) {
    const first = i * 4;
    for (const [along, across] of [
      [0, -1],
      [0, 1],
      [1, -1],
      [1, 1],
    ] as const) {
      shaft.push(i, along, across);
    }
    indices.push(first, first + 2, first + 1, first + 1, first + 2, first + 3);
  }
  const geometry = new THREE.BufferGeometry();
  // The shader places every vertex; three still wants positions.
  geometry.setAttribute(
    'position',
    new THREE.Float32BufferAttribute(new Float32Array(SHAFT_COUNT * 4 * 3), 3),
  );
  geometry.setAttribute('aShaft', new THREE.Float32BufferAttribute(shaft, 3));
  geometry.setIndex(indices);
  return geometry;
}

export function createLightShafts(bounds: TankBounds, floorY: number): LightShafts {
  const uniforms: ShaftUniforms = {
    uShafts: {
      value: SHAFTS.map(
        (s) => new THREE.Vector4(s.x * bounds.halfWidth, s.z * bounds.halfDepth, s.width, s.seed),
      ),
    },
    uShaftDir: { value: DIRECTION.clone() },
    uShaftLength: { value: (bounds.halfHeight - floorY) / -DIRECTION.y },
    uShaftSurfaceY: { value: bounds.halfHeight },
    uShaftTime: { value: 0 },
    uShaftStrength: { value: 0 },
  };
  const color = new THREE.Color();
  const material = new THREE.ShaderMaterial({
    uniforms: {
      ...uniforms,
      ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
      uShaftColor: { value: color },
    },
    vertexShader: VERTEX,
    fragmentShader: SHAFT_FRAGMENT,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
    fog: true,
  });
  const mesh = new THREE.Mesh(ribbonGeometry(), material);
  mesh.frustumCulled = false;
  mesh.visible = false;

  return {
    mesh,
    uniforms,
    update(timeSec, lighting, art) {
      const strength = art.shafts.enabled ? art.shafts.strength * lighting.shaft : 0;
      uniforms.uShaftStrength.value = strength;
      uniforms.uShaftTime.value = loopTime(timeSec);
      // Written straight to the screen, so the sRGB colour goes in as is.
      const c = lighting.shaftColor;
      color.setRGB(c.r, c.g, c.b, THREE.LinearSRGBColorSpace);
      // No beams, no pixels: at night the ribbons cost nothing.
      mesh.visible = strength > 0.001;
    },
    dispose() {
      mesh.geometry.dispose();
      material.dispose();
    },
  };
}
