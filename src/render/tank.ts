import { createNoise2D, type NoiseFunction2D } from 'simplex-noise';
import * as THREE from 'three';
import { clamp, smoothstep } from '../sim/math';
import { createRng } from '../sim/rng';
import type { TankBounds } from '../sim/world';
import type { ArtTuning } from './art-tuning';
import type { Caustics } from './caustics';
import { releaseGeometryAfterUpload } from './geometry-release';
import { type Lighting, type Rgb, TOP_LIGHT } from './lighting';
import { glslDrift, glslWave } from './loop-time';
import { grainPattern, toBytes } from './patterns';
import { replaceOnce } from './shader';

/** sRGB hex colours of the water; fogged objects fade to exactly `water` on screen. */
const WATER = 0x0b2a30;
const WATER_TOP = 0x1f5560;
const WATER_DEEP = 0x05141a;
const AIR = 0x13222a;
/** Rings on the surface: how many at once, how fast they spread (sim units/s) and how long they last. */
const RIPPLES = 4;
/** Face size (px) of the environment map the fish and leaves reflect. */
const ENVIRONMENT_SIZE = 64;
const RIPPLE_SPEED = 0.12;
const RIPPLE_SEC = 1.6;
/** The surface sheet reaches this many half-depths behind the centre. */
const SURFACE_BACK = 6;
const SURFACE_GLOW = new THREE.Vector3(0.05, 0.07, 0.07);
const SAND_LIGHT = 0x7a705c;
const SAND_DARK = 0x37332b;
/** The sand is the same for every fish; it is scenery, not part of the seeded simulation. */
const SAND_SEED = 0x5a4d;
/** Sand floor sits this far below the bottom of the swimming space (sim units). */
const SAND_DROP = 0.05;
const SAND_WIDTH = 10;
const SAND_FRONT = 6;
const SAND_BACK = -1.3;
/** Substrate banks up toward the back, as aquascapes usually do. */
const SAND_RISE = 0.08;
/** Behind the swimming space the sand fades into the water colour, hiding its far edge. */
const SAND_FADE_FROM = -0.7;
/** Fog starts at the tank's centre and is complete this far behind it. */
const FOG_DEPTH = 5.5;
/** Sand grains: pattern size, and pattern tiles per sim unit at two scales (fine, coarse). */
const GRAIN_SIZE = 256;
const GRAIN_FINE = 1.6;
const GRAIN_COARSE = 0.45;
/** How far a grain lightens or darkens the sand at full strength. */
const GRAIN_CONTRAST = 1.1;

export interface Tank {
  /** Re-aims the backdrop after the camera moves. */
  fitBackdrop(camera: THREE.PerspectiveCamera): void;
  /** Moves the soft shadow under the fish, stretched along its heading; `bodyLength` scales it. */
  placeShadow(fish: THREE.Vector3, yaw: number, bodyLength: number): void;
  /** Applies the time of day's light. */
  setLighting(lighting: Readonly<Lighting>): void;
  /** Starts a ring on the water surface at (x, z); `timeSec` is the render clock. */
  addRipple(x: number, z: number, timeSec: number, strength: number): void;
  /** Animates the surface (shimmer and ripples) and applies the live art settings. */
  update(timeSec: number, art: Readonly<ArtTuning>): void;
  /** Height of the sand at (x, z): where pellets come to rest. */
  floorAt(x: number, z: number): number;
  dispose(): void;
}

/** Height of the sand surface above its base level at (x, z). */
export function sandHeight(noise: NoiseFunction2D, x: number, z: number): number {
  const dunes = 0.035 * noise(x * 0.9, z * 0.9);
  const lumps = 0.01 * noise(x * 3.7 + 11, z * 3.7);
  const ripples = 0.004 * Math.sin(x * 9 + 2 * noise(x * 0.5, z * 0.5 + 7));
  return dunes + lumps + ripples;
}

/** Colours read verbatim by raw shaders, which write sRGB straight to the screen. */
function srgb(hex: number): THREE.Color {
  return new THREE.Color().setHex(hex, THREE.LinearSRGBColorSpace);
}

/** Writes an sRGB colour into a uniform read verbatim by a raw shader. */
function setRaw(color: THREE.Color, c: Readonly<Rgb>): void {
  color.setRGB(c.r, c.g, c.b, THREE.LinearSRGBColorSpace);
}

function createBackdrop(): THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial> {
  const material = new THREE.ShaderMaterial({
    uniforms: {
      uTop: { value: srgb(WATER_TOP) },
      uHorizon: { value: srgb(WATER) },
      uDeep: { value: srgb(WATER_DEEP) },
      uGlow: { value: SURFACE_GLOW },
      uHorizonY: { value: 0.4 },
      uAir: { value: srgb(AIR) },
      uWaterLine: { value: 1.1 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = vec4( position.xy, 1.0, 1.0 );
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uTop;
      uniform vec3 uHorizon;
      uniform vec3 uDeep;
      uniform vec3 uGlow;
      uniform float uHorizonY;
      uniform vec3 uAir;
      uniform float uWaterLine;
      varying vec2 vUv;
      void main() {
        float y = vUv.y;
        vec3 color = y > uHorizonY
          ? mix( uHorizon, uTop, smoothstep( uHorizonY, 1.0, y ) )
          : mix( uDeep, uHorizon, smoothstep( 0.0, uHorizonY, y ) );
        // Light pooling under the surface, strongest at the top centre.
        float glow = exp( -pow( ( vUv.x - 0.5 ) * 1.8, 2.0 ) - pow( ( 1.0 - y ) * 2.4, 2.0 ) );
        color += uGlow * glow;
        float vignette = smoothstep( 1.25, 0.3, length( ( vUv - 0.5 ) * vec2( 1.2, 1.0 ) ) );
        color *= mix( 0.65, 1.0, vignette );
        // Above the water line: air over the tank, a dim room behind the glass.
        float above = smoothstep( uWaterLine, uWaterLine + 0.002, y );
        vec3 air = uAir * mix( 1.0, 0.75, smoothstep( uWaterLine, 1.0, y ) );
        color = mix( color, air * mix( 0.8, 1.0, vignette ), above );
        // Dither so the 8-bit gradient does not band.
        float noise = fract( 52.9829189 * fract( dot( gl_FragCoord.xy, vec2( 0.06711056, 0.00583715 ) ) ) );
        gl_FragColor = vec4( color + ( noise - 0.5 ) / 255.0, 1.0 );
      }
    `,
    depthTest: false,
    depthWrite: false,
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material);
  mesh.frustumCulled = false;
  mesh.renderOrder = -1;
  return mesh;
}

function sandRise(z: number): number {
  return SAND_RISE * clamp(-z / -SAND_BACK, 0, 1);
}

/** Height of the sand at (x, z) in a tank of `bounds`: where pellets and the plant's rhizome rest. */
export function createFloor(bounds: TankBounds): (x: number, z: number) => number {
  const noise = createNoise2D(createRng(SAND_SEED));
  const baseY = -bounds.halfHeight - SAND_DROP;
  return (x, z) => baseY + sandRise(z) + sandHeight(noise, x, z);
}

function createGrainTexture(): THREE.DataTexture {
  const texture = new THREE.DataTexture(
    toBytes(grainPattern(GRAIN_SIZE, SAND_SEED)),
    GRAIN_SIZE,
    GRAIN_SIZE,
    THREE.RedFormat,
    THREE.UnsignedByteType,
  );
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  // Seen at a slant: anisotropy keeps the near grains crisp without the far ones shimmering.
  texture.anisotropy = 8;
  texture.needsUpdate = true;
  return texture;
}

interface SandUniforms {
  uGrainMap: { value: THREE.Texture };
  uGrain: { value: number };
}

/**
 * Lambert sand with fine grains and caustics, whose fog also thickens toward the back edge, so
 * the edge melts into the water.
 */
function createSandMaterial(caustics: Caustics, sand: SandUniforms): THREE.MeshLambertMaterial {
  // The top light is tuned for the fish; the sand only needs a share of it.
  const material = new THREE.MeshLambertMaterial({ vertexColors: true, color: 0x9a9a9a });
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, sand);
    const declare = '#include <common>\nvarying vec3 vSandWorld;';
    shader.vertexShader = replaceOnce(shader.vertexShader, '#include <common>', declare);
    shader.vertexShader = replaceOnce(
      shader.vertexShader,
      '#include <begin_vertex>',
      '#include <begin_vertex>\nvSandWorld = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;',
    );
    shader.fragmentShader = replaceOnce(
      shader.fragmentShader,
      '#include <common>',
      `${declare}\nuniform sampler2D uGrainMap;\nuniform float uGrain;`,
    );
    shader.fragmentShader = replaceOnce(
      shader.fragmentShader,
      '#include <color_fragment>',
      `#include <color_fragment>
      {
        // Fine grains over a coarser mottle; both average out to the sand's own colour.
        float fine = texture2D( uGrainMap, vSandWorld.xz * ${GRAIN_FINE.toFixed(3)} ).r;
        float coarse = texture2D( uGrainMap, vSandWorld.xz * ${GRAIN_COARSE.toFixed(3)} + 0.37 ).r;
        float grain = 0.7 * ( fine - 0.5 ) + 0.3 * ( coarse - 0.5 );
        diffuseColor.rgb *= 1.0 + uGrain * ${GRAIN_CONTRAST.toFixed(3)} * grain;
      }`,
    );
    shader.fragmentShader = replaceOnce(
      shader.fragmentShader,
      '#include <fog_fragment>',
      `#ifdef USE_FOG
        float fogFactor = smoothstep( fogNear, fogFar, vFogDepth );
        fogFactor = max( fogFactor, smoothstep( ${SAND_FADE_FROM.toFixed(3)}, ${SAND_BACK.toFixed(3)}, vSandWorld.z ) );
        gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor, fogFactor );
      #endif`,
    );
    caustics.inject(shader);
  };
  material.customProgramCacheKey = () => 'bettabyte-sand';
  return material;
}

/** The water surface seen from below; shares the caustics' clock and pattern. */
export const SURFACE_FRAGMENT = /* glsl */ `
  uniform vec3 uColor;
  uniform float uFront;
  uniform float uBack;
  uniform vec4 uRipples[ ${RIPPLES} ];
  uniform sampler2D uCausticMap;
  uniform float uCausticTime;
  uniform float uCausticScale;
  varying vec3 vWorld;
  void main() {
    float front = smoothstep( uBack, uFront, vWorld.z );
    // The waves that focus the caustics, seen from below: two copies of the light network
    // drifting apart and bent by slow swells, so the sheet ripples instead of tiling. Every rate
    // loops with the caustics' clock (loop-time.ts).
    vec2 p = vWorld.xz * uCausticScale;
    float t = uCausticTime;
    vec2 bend = vec2( sin( p.y * 7.0 + t * ${glslWave(0.5)} ), sin( p.x * 6.0 - t * ${glslWave(0.45)} ) ) * 0.03;
    float a = texture2D( uCausticMap, p + bend + vec2( ${glslDrift(0.013)}, ${glslDrift(0.004)} ) * t ).r;
    float b = texture2D( uCausticMap, mat2( 0.8, -0.6, 0.6, 0.8 ) * p * 0.63 - bend + vec2( -${glslDrift(0.006)}, ${glslDrift(0.011)} ) * t ).r;
    float shimmer = clamp( a + 0.6 * b, 0.0, 1.0 );
    float ring = 0.0;
    for ( int i = 0; i < ${RIPPLES}; i++ ) {
      vec4 r = uRipples[ i ];
      float d = length( vWorld.xz - r.xy );
      float edge = r.z * ${RIPPLE_SPEED.toFixed(3)};
      float band = exp( -pow( ( d - edge ) / 0.012, 2.0 ) );
      ring += band * r.w * ( 1.0 - smoothstep( 0.0, ${RIPPLE_SEC.toFixed(2)}, r.z ) );
    }
    float meniscus = smoothstep( uFront - 0.03, uFront, vWorld.z );
    float alpha = 0.08 + 0.22 * front + 0.1 * shimmer * front + 0.35 * meniscus + 0.6 * ring;
    // Gone well before the far edge, which would otherwise draw a line across the water.
    alpha *= smoothstep( uBack, uBack * 0.45, vWorld.z );
    vec3 color = uColor * ( 0.75 + 0.45 * shimmer + 0.5 * meniscus + 0.8 * ring );
    gl_FragColor = vec4( color, clamp( alpha, 0.0, 0.85 ) );
  }
`;

/**
 * The underside of the water surface, seen from just below: a faint sheet rippling with the same
 * light network the caustics cast, brightest along the front edge where it meets the glass, with
 * rings where the fish gulps air or food lands. It fades out before its far edge, so the edge
 * never shows as a line across the water.
 */
function createSurface(
  bounds: TankBounds,
  caustics: Caustics,
): THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial> {
  const ripples: THREE.Vector4[] = [];
  for (let i = 0; i < RIPPLES; i++) ripples.push(new THREE.Vector4(0, 0, RIPPLE_SEC, 0));
  const { uCausticMap, uCausticTime, uCausticScale } = caustics.uniforms;
  const material = new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: srgb(0x5f9aa3) },
      uFront: { value: bounds.halfDepth },
      uBack: { value: -bounds.halfDepth * SURFACE_BACK },
      uRipples: { value: ripples },
      uCausticMap,
      uCausticTime,
      uCausticScale,
    },
    vertexShader: /* glsl */ `
      varying vec3 vWorld;
      void main() {
        vec4 world = modelMatrix * vec4( position, 1.0 );
        vWorld = world.xyz;
        gl_Position = projectionMatrix * viewMatrix * world;
      }
    `,
    fragmentShader: SURFACE_FRAGMENT,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  // Wider and deeper than the tank so its edges never show; it fades out behind the back glass.
  const back = bounds.halfDepth * SURFACE_BACK;
  const geometry = new THREE.PlaneGeometry(bounds.halfWidth * 6, bounds.halfDepth + back);
  geometry.rotateX(-Math.PI / 2);
  geometry.translate(0, bounds.halfHeight, (bounds.halfDepth - back) / 2);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.renderOrder = 2;
  return mesh;
}

function createSand(
  noise: NoiseFunction2D,
  baseY: number,
  caustics: Caustics,
  sand: SandUniforms,
): THREE.Mesh {
  const depth = SAND_FRONT - SAND_BACK;
  const geometry = new THREE.PlaneGeometry(SAND_WIDTH, depth, 100, 44);
  geometry.rotateX(-Math.PI / 2);
  geometry.translate(0, baseY, (SAND_FRONT + SAND_BACK) / 2);
  const position = geometry.getAttribute('position');
  const colors = new Float32Array(position.count * 3);
  const light = new THREE.Color(SAND_LIGHT);
  const dark = new THREE.Color(SAND_DARK);
  const color = new THREE.Color();
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i);
    const z = position.getZ(i);
    const height = sandHeight(noise, x, z);
    position.setY(i, baseY + sandRise(z) + height);
    const speckle = 0.5 + 0.5 * noise(x * 23, z * 23);
    color.copy(dark).lerp(light, clamp(0.55 + height * 9 + (speckle - 0.5) * 0.35, 0, 1));
    color.toArray(colors, i * 3);
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geometry.computeVertexNormals();
  releaseGeometryAfterUpload(geometry);
  return new THREE.Mesh(geometry, createSandMaterial(caustics, sand));
}

function createShadow(): THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial> {
  const material = new THREE.ShaderMaterial({
    uniforms: { uOpacity: { value: 0.3 } },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uOpacity;
      varying vec2 vUv;
      void main() {
        float d = length( ( vUv - 0.5 ) * vec2( 1.0, 2.2 ) ) * 2.0;
        float a = uOpacity * pow( 1.0 - smoothstep( 0.0, 1.0, d ), 2.0 );
        gl_FragColor = vec4( 0.0, 0.0, 0.0, a );
      }
    `,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  const geometry = new THREE.PlaneGeometry(1, 1);
  geometry.rotateX(-Math.PI / 2);
  return new THREE.Mesh(geometry, material);
}

/** Gradient sky for reflections: bright from above (the light over the tank), dim below. */
function createEnvironment(renderer: THREE.WebGLRenderer): THREE.WebGLRenderTarget {
  const scene = new THREE.Scene();
  const material = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = normalize( position );
        gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        float up = vDir.y;
        vec3 color = mix( vec3( 0.02, 0.05, 0.05 ), vec3( 0.25, 0.5, 0.55 ), smoothstep( -0.4, 0.6, up ) );
        color += vec3( 2.2, 2.3, 2.2 ) * pow( max( up, 0.0 ), 24.0 );
        gl_FragColor = vec4( color, 1.0 );
      }
    `,
  });
  const sphere = new THREE.Mesh(new THREE.SphereGeometry(10, 32, 16), material);
  scene.add(sphere);
  const generator = new THREE.PMREMGenerator(renderer);
  // The scene is a smooth gradient with one soft highlight: the default 256 px faces would
  // hold about 6 MB of half-float texels for nothing a 64 px face does not show.
  const target = generator.fromScene(scene, 0.02, 0.1, 100, { size: ENVIRONMENT_SIZE });
  generator.dispose();
  sphere.geometry.dispose();
  material.dispose();
  return target;
}

/** `caustics` is shared with the renderer, which animates it; the tank only draws with it. */
export function createTank(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  bounds: TankBounds,
  caustics: Caustics,
): Tank {
  const noise = createNoise2D(createRng(SAND_SEED));
  const baseY = -bounds.halfHeight - SAND_DROP;
  const floor = createFloor(bounds);

  const fog = new THREE.Fog(WATER, 3, 3 + FOG_DEPTH);
  scene.fog = fog;
  const environment = createEnvironment(renderer);
  scene.environment = environment.texture;

  const hemi = new THREE.HemisphereLight(0xcfefff, 0x3a3020, 0.9);
  scene.add(hemi);
  const top = new THREE.DirectionalLight(0xfff4e6, 2.4);
  top.position.set(TOP_LIGHT.x, TOP_LIGHT.y, TOP_LIGHT.z);
  scene.add(top);
  // Cool light from behind so the thin fins glow at the edges.
  const rim = new THREE.DirectionalLight(0x7fd0ff, 0.7);
  rim.position.set(-2, 1.5, -3);
  scene.add(rim);

  const backdrop = createBackdrop();
  const sandUniforms: SandUniforms = {
    uGrainMap: { value: createGrainTexture() },
    uGrain: { value: 1 },
  };
  const sand = createSand(noise, baseY, caustics, sandUniforms);
  const shadow = createShadow();
  const surface = createSurface(bounds, caustics);
  scene.add(backdrop, sand, shadow, surface);
  let shadowScale = 1;
  let nextRipple = 0;
  const rippleStart: number[] = new Array<number>(RIPPLES).fill(Number.NEGATIVE_INFINITY);

  const horizon = new THREE.Vector3();
  return {
    fitBackdrop(camera) {
      camera.updateMatrixWorld();
      fog.near = camera.position.length();
      fog.far = fog.near + FOG_DEPTH;
      horizon.set(0, baseY + SAND_RISE, SAND_BACK).project(camera);
      backdrop.material.uniforms.uHorizonY.value = clamp(horizon.y * 0.5 + 0.5, 0.05, 0.95);
      // The water line is where the surface meets the front glass.
      horizon.set(0, bounds.halfHeight, bounds.halfDepth).project(camera);
      backdrop.material.uniforms.uWaterLine.value = horizon.y * 0.5 + 0.5;
    },
    placeShadow(fish, yaw, bodyLength) {
      const floor = baseY + sandRise(fish.z) + sandHeight(noise, fish.x, fish.z);
      const height = Math.max(fish.y - floor, 0);
      // Higher up: larger and fainter, as under a broad light from above.
      const spread = 1 + height * 1.5;
      // Centre it a little behind the pivot, where the long fins are.
      const back = 0.2 * bodyLength;
      shadow.position.set(
        fish.x - Math.cos(yaw) * back,
        floor + 0.01,
        fish.z + Math.sin(yaw) * back,
      );
      shadow.rotation.y = yaw;
      shadow.scale.set(bodyLength * 1.8 * spread, 1, bodyLength * 1.8 * spread);
      shadow.material.uniforms.uOpacity.value =
        0.32 * shadowScale * (1 - smoothstep(0, 1.6, height));
    },
    setLighting(l) {
      hemi.intensity = l.hemiIntensity;
      hemi.color.setRGB(l.hemiSky.r, l.hemiSky.g, l.hemiSky.b, THREE.SRGBColorSpace);
      hemi.groundColor.setRGB(l.hemiGround.r, l.hemiGround.g, l.hemiGround.b, THREE.SRGBColorSpace);
      top.intensity = l.topIntensity;
      top.color.setRGB(l.top.r, l.top.g, l.top.b, THREE.SRGBColorSpace);
      rim.intensity = l.rimIntensity;
      rim.color.setRGB(l.rim.r, l.rim.g, l.rim.b, THREE.SRGBColorSpace);
      scene.environmentIntensity = l.environment;
      const u = backdrop.material.uniforms;
      setRaw(u.uTop.value, l.waterTop);
      setRaw(u.uHorizon.value, l.water);
      setRaw(u.uDeep.value, l.waterDeep);
      u.uGlow.value.set(l.glow.r, l.glow.g, l.glow.b);
      setRaw(u.uAir.value, l.air);
      // Fog colour reaches the screen unchanged (fog mixes after the colour-space conversion),
      // so it is given as sRGB to land exactly on the backdrop's horizon.
      fog.color.setRGB(l.water.r, l.water.g, l.water.b, THREE.SRGBColorSpace);
      setRaw(surface.material.uniforms.uColor.value, l.surface);
      shadowScale = l.shadow;
    },
    addRipple(x, z, timeSec, strength) {
      const ripple = surface.material.uniforms.uRipples.value[nextRipple] as THREE.Vector4;
      ripple.set(x, z, 0, strength);
      rippleStart[nextRipple] = timeSec;
      nextRipple = (nextRipple + 1) % RIPPLES;
    },
    update(timeSec, art) {
      sandUniforms.uGrain.value = art.sand.grain;
      const u = surface.material.uniforms;
      const ripples = u.uRipples.value as THREE.Vector4[];
      for (let i = 0; i < RIPPLES; i++) {
        const ripple = ripples[i] as THREE.Vector4;
        ripple.z = Math.min(timeSec - (rippleStart[i] ?? 0), RIPPLE_SEC);
      }
    },
    floorAt(x, z) {
      return floor(x, z);
    },
    dispose() {
      for (const mesh of [backdrop, sand, shadow, surface]) {
        mesh.geometry.dispose();
        (mesh.material as THREE.Material).dispose();
      }
      environment.dispose();
      sandUniforms.uGrainMap.value.dispose();
    },
  };
}
