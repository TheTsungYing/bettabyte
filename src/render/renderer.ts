import * as THREE from 'three';
import { clamp } from '../sim/math';
import type { TankBounds, Vec3, WorldView } from '../sim/world';
import { type ArtTuning, createArtTuning } from './art-tuning';
import { createCaustics } from './caustics';
import { createDebugMarkers } from './debug-markers';
import { createDecorView, type DecorView } from './decor';
import type { DecorModel } from './decor-model';
import { createEffects, type Effects } from './effects';
import { createFishView } from './fish/fish-view';
import type { FishModel } from './fish/model';
import { createGpuTimer } from './gpu-timer';
import { createLightShafts, type LightShafts } from './light-shafts';
import { createLighting, lightingFor } from './lighting';
import { createNestView, type NestView } from './nest';
import { createParticles, type Particles } from './particles';
import { glassUnitsPerPixel, pointerToGlass } from './pointer-glass';
import { createTank, type Tank } from './tank';
import { releaseImageAfterUpload } from './texture-release';

/** Upper bound on devicePixelRatio before renderScale is applied; fill rate dominates GPU cost (ADR 0004). */
export const MAX_DEVICE_PIXEL_RATIO = 1;

export interface RendererOptions {
  /** Multiplier on the capped device pixel ratio (Lively `renderScale`, 0.5 to 1). */
  renderScale?: number;
  /** Live settings of the phase 5 effects; the `?debug` art panel writes into the same object. */
  art?: ArtTuning;
}

/** Per-frame renderer numbers for the debug overlay; one object, overwritten in place. */
export interface RenderStats {
  drawCalls: number;
  triangles: number;
  geometries: number;
  textures: number;
  /** Effective pixel ratio after the DPR cap and render scale. */
  pixelRatio: number;
  gpu: string;
  /** Smoothed GPU time per frame (ms), measured only while the debug panel shows; NaN if unknown. */
  gpuMs: number;
  /** False when the browser withholds GPU timer queries. */
  gpuTimer: boolean;
}

export interface Renderer {
  /** Draws the world; `alpha` interpolates between the previous and latest sim tick. */
  render(world: WorldView, alpha: number, timeSec: number): void;
  resize(): void;
  setRenderScale(scale: number): void;
  /** Shows debug markers in the tank: senses, pointer, last known position, behavior target. */
  setDebugVisible(visible: boolean): void;
  /** Projects a normalized pointer position (+y up) onto the front glass of `bounds`. */
  pointerToGlass(x: number, y: number, bounds: TankBounds, out: Vec3): Vec3;
  /** Like `pointerToGlass`, but a click in the strip of air above the water stays above it. */
  clickToGlass(x: number, y: number, bounds: TankBounds, out: Vec3): Vec3;
  /** Sim units on the front glass per CSS pixel, for converting pointer travel. */
  glassUnitsPerPixel(bounds: TankBounds): number;
  readonly stats: Readonly<RenderStats>;
  dispose(): void;
}

export function computePixelRatio(devicePixelRatio: number, renderScale: number): number {
  const dpr = Number.isFinite(devicePixelRatio) && devicePixelRatio > 0 ? devicePixelRatio : 1;
  return Math.min(dpr, MAX_DEVICE_PIXEL_RATIO) * clamp(renderScale, 0.1, 1);
}

function detectGpu(gl: WebGLRenderingContext | WebGL2RenderingContext): string {
  // Tells the iGPU from the dGPU on hybrid laptops/desktops (we ask for 'low-power').
  const ext = gl.getExtension('WEBGL_debug_renderer_info');
  const name: unknown = gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER);
  return typeof name === 'string' ? name : 'unknown';
}

const CAMERA_FOV_DEG = 40;
const FRAME_MARGIN = 1.1;
/** The water line sits this far (fraction of the screen height) below the top edge. */
const AIR_BAND = 0.07;
/** Camera sits a touch above the middle and looks a touch down, like eyes level with the tank. */
const CAMERA_RISE = 0.04;
const CAMERA_DIP = 0.04;

/**
 * Frames the tank with a strip of air above the water at the top of the screen (where a click
 * feeds). Wide screens show more sand rather than more air. `camera.aspect` must be current.
 */
export function frameTank(camera: THREE.PerspectiveCamera, bounds: TankBounds): void {
  const halfFov = THREE.MathUtils.degToRad(camera.fov / 2);
  const h = bounds.halfHeight;
  // Height needed at the front glass: margin below the sand line, the air band above water.
  const needed = (h + h * FRAME_MARGIN) / (2 * (1 - AIR_BAND));
  const halfExtent = Math.max(needed, (bounds.halfWidth * FRAME_MARGIN) / camera.aspect);
  const centre = h - halfExtent * (1 - 2 * AIR_BAND);
  const distance = halfExtent / Math.tan(halfFov) + bounds.halfDepth;
  camera.position.set(0, centre + h * CAMERA_RISE, distance);
  camera.lookAt(0, centre - h * CAMERA_DIP, 0);
  camera.updateMatrixWorld();
}

/** `fishModel` and `decorModel` become the renderer's: they are disposed with it. */
export function createRenderer(
  canvas: HTMLCanvasElement,
  fishModel: FishModel,
  decorModel: DecorModel,
  options: RendererOptions = {},
): Renderer {
  let renderScale = options.renderScale ?? 1;
  const art = options.art ?? createArtTuning();
  for (const texture of [
    ...Object.values(fishModel.textures),
    ...Object.values(decorModel.textures),
  ]) {
    releaseImageAfterUpload(texture);
  }

  const renderer = new THREE.WebGLRenderer({
    canvas,
    // MSAA roughly doubled GPU load on an iGPU at 1080p (docs/pitfalls/performance.md); the
    // fish is small, dark on dark, and its fins already fade out at the edges.
    antialias: false,
    powerPreference: 'low-power',
  });
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.1;

  const stats: RenderStats = {
    drawCalls: 0,
    triangles: 0,
    geometries: 0,
    textures: 0,
    pixelRatio: 1,
    gpu: detectGpu(renderer.getContext()),
    gpuMs: Number.NaN,
    gpuTimer: false,
  };
  const gpuTimer = createGpuTimer(renderer.getContext());
  stats.gpuTimer = gpuTimer.supported;
  let timing = false;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(CAMERA_FOV_DEG, 1, 0.1, 30);

  const fish = createFishView(fishModel, {
    maxAnisotropy: renderer.capabilities.getMaxAnisotropy(),
    art,
  });
  scene.add(fish.group);

  const markers = createDebugMarkers();
  scene.add(markers.group);

  let tank: Tank | null = null;
  let tankBounds: TankBounds | null = null;
  let decor: DecorView | null = null;
  let effects: Effects | null = null;
  let nest: NestView | null = null;
  let shafts: LightShafts | null = null;
  let particles: Particles | null = null;
  const lighting = createLighting();
  const caustics = createCaustics(0);
  for (const { material, strength } of fish.causticSurfaces) caustics.addTo(material, strength);

  function ensureTank(bounds: TankBounds): void {
    if (tankBounds === bounds) return;
    tank?.dispose();
    caustics.uniforms.uCausticSurfaceY.value = bounds.halfHeight;
    tank = createTank(renderer, scene, bounds, caustics);
    tankBounds = bounds;
    fitCamera();
  }

  function ensureScenery(world: WorldView, current: Tank): void {
    if (decor) return;
    decor = createDecorView(world.decor, world.bounds, decorModel, {
      bodyLength: world.tuning.bodyLength,
      floorAt: current.floorAt,
      art,
      maxAnisotropy: renderer.capabilities.getMaxAnisotropy(),
    });
    // The light from the rippling surface falls on the plant and on the fish's back too; less
    // on the fish than on the pale sand, and less again on its thin fins.
    caustics.addTo(decor.plantMaterial, 0.8);
    effects = createEffects(current);
    nest = createNestView(world.nest, world.decor, world.tuning.bodyLength);
    shafts = createLightShafts(world.bounds, -world.bounds.halfHeight);
    particles = createParticles(world.bounds, shafts.uniforms);
    particles.fit(camera);
    scene.add(decor.group, effects.group, nest.mesh, shafts.mesh, particles.points);
  }

  function fitCamera(): void {
    if (!tankBounds) return;
    frameTank(camera, tankBounds);
    tank?.fitBackdrop(camera);
    particles?.fit(camera);
  }

  function resize(): void {
    const width = Math.max(1, canvas.clientWidth);
    const height = Math.max(1, canvas.clientHeight);
    stats.pixelRatio = computePixelRatio(window.devicePixelRatio, renderScale);
    renderer.setPixelRatio(stats.pixelRatio);
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    fitCamera();
  }

  resize();

  return {
    render(world, alpha, timeSec) {
      ensureTank(world.bounds);
      if (tank) {
        ensureScenery(world, tank);
        lightingFor(world.daylight.level, world.daylight.warmth, lighting);
        tank.setLighting(lighting);
        tank.update(timeSec, art);
        caustics.update(timeSec, lighting, art);
        shafts?.update(timeSec, lighting, art);
        particles?.update(timeSec, lighting, art, stats.pixelRatio);
      }
      effects?.update(world, timeSec);
      decor?.update(timeSec);
      nest?.update(world.nest);
      fish.update(world, alpha, timeSec);
      tank?.placeShadow(fish.group.position, fish.group.rotation.y, world.tuning.bodyLength);
      markers.update(world, fish.group, timeSec);
      if (timing) gpuTimer.begin();
      renderer.render(scene, camera);
      if (timing) {
        gpuTimer.end();
        stats.gpuMs = gpuTimer.ms;
      }
      const { info } = renderer;
      stats.drawCalls = info.render.calls;
      stats.triangles = info.render.triangles;
      stats.geometries = info.memory.geometries;
      stats.textures = info.memory.textures;
    },
    resize,
    setRenderScale(scale) {
      renderScale = scale;
      resize();
    },
    setDebugVisible(visible) {
      markers.group.visible = visible;
      // Timer queries are cheap, but only the panel reads them.
      timing = visible;
    },
    pointerToGlass(x, y, bounds, out) {
      ensureTank(bounds);
      return pointerToGlass(camera, bounds, x, y, out);
    },
    clickToGlass(x, y, bounds, out) {
      ensureTank(bounds);
      return pointerToGlass(camera, bounds, x, y, out, bounds.halfHeight);
    },
    glassUnitsPerPixel(bounds) {
      ensureTank(bounds);
      return glassUnitsPerPixel(camera, bounds, canvas.clientHeight);
    },
    stats,
    dispose() {
      fish.dispose();
      tank?.dispose();
      if (decor) decor.dispose();
      else decorModel.dispose();
      effects?.dispose();
      nest?.dispose();
      shafts?.dispose();
      particles?.dispose();
      markers.dispose();
      gpuTimer.dispose();
      caustics.dispose();
      renderer.dispose();
    },
  };
}
