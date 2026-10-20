import * as THREE from 'three';
import { clamp } from '../sim/math';
import type { TankBounds, Vec3, WorldView } from '../sim/world';
import { createDebugMarkers } from './debug-markers';
import { createFishView } from './fish/fish-view';
import { glassUnitsPerPixel, pointerToGlass } from './pointer-glass';
import { createTank, type Tank } from './tank';

/** Upper bound on devicePixelRatio before renderScale is applied; fill rate dominates GPU cost (ADR 0004). */
export const MAX_DEVICE_PIXEL_RATIO = 1;

export interface RendererOptions {
  /** Multiplier on the capped device pixel ratio (Lively `renderScale`, 0.5 to 1). */
  renderScale?: number;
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
/** Camera sits a touch above the middle and looks a touch down, like eyes level with the tank. */
const CAMERA_RISE = 0.04;
const CAMERA_DIP = 0.04;

export function createRenderer(canvas: HTMLCanvasElement, options: RendererOptions = {}): Renderer {
  let renderScale = options.renderScale ?? 1;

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
  };

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(CAMERA_FOV_DEG, 1, 0.1, 30);

  const fish = createFishView();
  scene.add(fish.group);

  const markers = createDebugMarkers();
  scene.add(markers.group);

  let tank: Tank | null = null;
  let tankBounds: TankBounds | null = null;

  function ensureTank(bounds: TankBounds): void {
    if (tankBounds === bounds) return;
    tank?.dispose();
    tank = createTank(renderer, scene, bounds);
    tankBounds = bounds;
    fitCamera();
  }

  function fitCamera(): void {
    const bounds = tankBounds;
    if (!bounds) return;
    const halfFov = THREE.MathUtils.degToRad(CAMERA_FOV_DEG / 2);
    const halfExtent = Math.max(bounds.halfHeight, bounds.halfWidth / camera.aspect);
    const distance = (halfExtent * FRAME_MARGIN) / Math.tan(halfFov) + bounds.halfDepth;
    camera.position.set(0, bounds.halfHeight * CAMERA_RISE, distance);
    camera.lookAt(0, -bounds.halfHeight * CAMERA_DIP, 0);
    camera.updateMatrixWorld();
    tank?.fitBackdrop(camera);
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
      fish.update(world, alpha, timeSec);
      tank?.placeShadow(fish.group.position, fish.group.rotation.y, world.tuning.bodyLength);
      markers.update(world, fish.group, timeSec);
      renderer.render(scene, camera);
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
    },
    pointerToGlass(x, y, bounds, out) {
      ensureTank(bounds);
      return pointerToGlass(camera, bounds, x, y, out);
    },
    glassUnitsPerPixel(bounds) {
      ensureTank(bounds);
      return glassUnitsPerPixel(camera, bounds, canvas.clientHeight);
    },
    stats,
    dispose() {
      fish.dispose();
      tank?.dispose();
      markers.dispose();
      renderer.dispose();
    },
  };
}
