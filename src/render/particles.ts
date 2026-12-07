import * as THREE from 'three';
import { createRng } from '../sim/rng';
import type { TankBounds } from '../sim/world';
import type { ArtTuning } from './art-tuning';
import { SHAFT_GLSL, type ShaftUniforms } from './light-shafts';
import type { Lighting } from './lighting';
import { glslFloat, glslWave, LOOP_SEC, loopTime } from './loop-time';

/**
 * Specks drifting in the water (the owner's Q7): one `Points` draw. All motion happens in the
 * vertex shader from the render clock, so the CPU only updates a few uniforms per frame.
 */

/** Room for the debug slider's maximum; the art setting chooses how many are drawn. */
export const MAX_SPECKS = 400;
/** Scenery, the same for every fish: not part of the seeded simulation. */
const SPECK_SEED = 0x5bec;
/** The water behind the back glass (sim units) where specks may still drift, faint in the fog. */
const BEHIND = 0.7;
/** Specks keep this far (sim units) inside the front glass. */
const FRONT_GAP = 0.04;
/** Sink speed (sim units/s) of the slowest and fastest speck. */
const SINK_MIN = 0.002;
const SINK_MAX = 0.012;

export interface SpeckLayout {
  /** x, y, z per speck: where it drifts about. */
  positions: Float32Array;
  /** Per speck: drift phase (0-1), sink speed (0-1), size (0-1), wobble (0-1). */
  seeds: Float32Array;
  /**
   * Per speck: how many times it sinks through the whole water in one loop (loop-time.ts), a
   * whole number, so it is back where it started when the loop wraps.
   */
  laps: Float32Array;
}

/**
 * Laps per loop for a speck whose sink seed is `seed` (0-1), in water `span` sim units tall: the
 * speed between SINK_MIN and SINK_MAX, rounded to whole trips through the water.
 */
export function sinkLaps(seed: number, span: number): number {
  const speed = SINK_MIN + (SINK_MAX - SINK_MIN) * seed;
  return Math.max(1, Math.round((speed * LOOP_SEC) / span));
}

/**
 * Where the specks start: spread through the visible water, from just behind the front glass to
 * a little behind the back glass. Fixed for every launch.
 */
export function layoutSpecks(bounds: TankBounds, count: number): SpeckLayout {
  const rng = createRng(SPECK_SEED);
  const positions = new Float32Array(count * 3);
  const seeds = new Float32Array(count * 4);
  const laps = new Float32Array(count);
  const span = 2 * bounds.halfHeight;
  const front = bounds.halfDepth - FRONT_GAP;
  const back = -bounds.halfDepth - BEHIND;
  for (let i = 0; i < count; i++) {
    positions[i * 3] = (rng() * 2 - 1) * (bounds.halfWidth + 0.2);
    positions[i * 3 + 1] = (rng() * 2 - 1) * bounds.halfHeight;
    positions[i * 3 + 2] = back + (front - back) * rng();
    for (let k = 0; k < 4; k++) seeds[i * 4 + k] = rng();
    laps[i] = sinkLaps(seeds[i * 4 + 1] as number, span);
  }
  return { positions, seeds, laps };
}

export const SPECK_VERTEX = /* glsl */ `
${SHAFT_GLSL}
attribute vec4 aSeed;
attribute float aLaps;
// Render time within one loop (loop-time.ts); every rate below loops with it.
uniform float uTime;
uniform float uBottom;
uniform float uTop;
uniform float uPixelRatio;
uniform float uNear;
uniform float uDepthSpan;
varying float vLight;
varying float vSoft;
varying float vDepth;
void main() {
  float t = uTime;
  vec4 s = aSeed;
  float span = uTop - uBottom;
  // Sink slowly; past the sand, come back in at the top. Whole trips per loop, so the wrap of
  // uTime puts every speck back where it was.
  float sink = aLaps * span / ${glslFloat(LOOP_SEC)};
  float y = uBottom + mod( position.y - uBottom - t * sink, span );
  vec3 p = vec3( position.x, y, position.z );
  // Wander in the faint currents.
  float a = mix( 0.015, 0.05, s.w );
  p += a * vec3(
    sin( t * ${glslWave(0.21)} + s.x * 6.3 ) + 0.4 * sin( t * ${glslWave(0.53)} + s.w * 9.1 ),
    0.5 * sin( t * ${glslWave(0.17)} + s.x * 4.1 ),
    sin( t * ${glslWave(0.19)} + s.z * 7.7 )
  );
  // Fade in and out at the top and bottom so the wrap never pops.
  float ends = smoothstep( 0.0, 0.12, y - uBottom ) * smoothstep( 0.0, 0.12, uTop - y );
  vec4 view = viewMatrix * vec4( p, 1.0 );
  float dist = -view.z;
  vDepth = dist;
  // 1 at the front glass, 0 at the back of the water: the nearest specks look bigger and out of
  // focus, far more than perspective alone would make them.
  float near = clamp( 1.0 - ( dist - uNear ) / uDepthSpan, 0.0, 1.0 );
  gl_PointSize = mix( 1.0, 2.2, s.z ) * mix( 1.0, 4.5, near * near ) * uPixelRatio;
  vSoft = smoothstep( 0.55, 1.0, near );
  vLight = ends * ( 0.55 + 0.45 * s.z ) * ( 1.0 + 5.0 * shaftLight( p ) );
  gl_Position = projectionMatrix * view;
}`;

const FRAGMENT = /* glsl */ `
uniform vec3 uColor;
uniform float uBrightness;
uniform float fogNear;
uniform float fogFar;
varying float vLight;
varying float vSoft;
varying float vDepth;
void main() {
  float d = length( gl_PointCoord - 0.5 ) * 2.0;
  // Out of focus specks spread their light into a soft disc.
  float disc = 1.0 - smoothstep( mix( 0.35, 0.0, vSoft ), 1.0, d );
  float light = disc * vLight * uBrightness * mix( 1.0, 0.45, vSoft );
  light *= 1.0 - smoothstep( fogNear, fogFar, vDepth );
  gl_FragColor = vec4( uColor * light, 1.0 );
}`;

export interface Particles {
  readonly points: THREE.Points;
  update(
    timeSec: number,
    lighting: Readonly<Lighting>,
    art: Readonly<ArtTuning>,
    pixelRatio: number,
  ): void;
  /** Re-aims the size falloff after the camera moves. */
  fit(camera: THREE.Camera): void;
  dispose(): void;
}

/** Brightness a lone speck adds at full strength, on the 0-1 screen scale. */
const SPECK_LIGHT = 0.22;

export function createParticles(bounds: TankBounds, shafts: ShaftUniforms): Particles {
  const layout = layoutSpecks(bounds, MAX_SPECKS);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(layout.positions, 3));
  geometry.setAttribute('aSeed', new THREE.BufferAttribute(layout.seeds, 4));
  geometry.setAttribute('aLaps', new THREE.BufferAttribute(layout.laps, 1));
  const uniforms = {
    ...shafts,
    ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
    uTime: { value: 0 },
    uBottom: { value: -bounds.halfHeight },
    uTop: { value: bounds.halfHeight },
    uPixelRatio: { value: 1 },
    uNear: { value: 3 },
    uDepthSpan: { value: 2 * bounds.halfDepth + BEHIND },
    // Faintly green-blue: what bits of plant and dust look like in this water.
    uColor: { value: new THREE.Color().setRGB(0.85, 0.95, 0.9, THREE.LinearSRGBColorSpace) },
    uBrightness: { value: 0 },
  };
  const material = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: SPECK_VERTEX,
    fragmentShader: FRAGMENT,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    fog: true,
  });
  const points = new THREE.Points(geometry, material);
  points.frustumCulled = false;

  return {
    points,
    update(timeSec, lighting, art, pixelRatio) {
      const { particles } = art;
      const count = particles.enabled ? Math.round(Math.min(particles.count, MAX_SPECKS)) : 0;
      geometry.setDrawRange(0, count);
      points.visible = count > 0;
      uniforms.uTime.value = loopTime(timeSec);
      uniforms.uPixelRatio.value = pixelRatio;
      uniforms.uBrightness.value = SPECK_LIGHT * particles.brightness * lighting.particles;
    },
    fit(camera) {
      // Specks at the front glass are the "near" ones the size falloff is measured from.
      uniforms.uNear.value = Math.max(camera.position.z - bounds.halfDepth, 0.1);
    },
    dispose() {
      geometry.dispose();
      material.dispose();
    },
  };
}
