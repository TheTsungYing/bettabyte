import * as THREE from 'three';
import { clamp, lerp } from '../sim/math';
import type { TankBounds, WorldView } from '../sim/world';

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

const BACKGROUND = 0x04070c;
const CAMERA_FOV_DEG = 40;
const FRAME_MARGIN = 1.15;

export function createRenderer(canvas: HTMLCanvasElement, options: RendererOptions = {}): Renderer {
  let renderScale = options.renderScale ?? 1;

  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    powerPreference: 'low-power',
  });
  renderer.setClearColor(BACKGROUND, 1);

  const stats: RenderStats = {
    drawCalls: 0,
    triangles: 0,
    geometries: 0,
    textures: 0,
    pixelRatio: 1,
    gpu: detectGpu(renderer.getContext()),
  };

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(CAMERA_FOV_DEG, 1, 0.1, 50);

  scene.add(new THREE.HemisphereLight(0xbfe3ff, 0x0a1420, 1.2));
  const keyLight = new THREE.DirectionalLight(0xffffff, 2);
  keyLight.position.set(2, 3, 4);
  scene.add(keyLight);

  // Placeholder "fish": a cube at the interpolated sim position.
  const fishGeometry = new THREE.BoxGeometry(0.18, 0.18, 0.18);
  const fishMaterial = new THREE.MeshStandardMaterial({ color: 0x3fb8af, roughness: 0.4 });
  const fish = new THREE.Mesh(fishGeometry, fishMaterial);
  scene.add(fish);

  let tank: THREE.LineSegments<THREE.EdgesGeometry, THREE.LineBasicMaterial> | null = null;
  let tankBounds: TankBounds | null = null;

  function ensureTank(bounds: TankBounds): void {
    if (tankBounds === bounds) return;
    if (tank) {
      scene.remove(tank);
      tank.geometry.dispose();
      tank.material.dispose();
    }
    const box = new THREE.BoxGeometry(
      bounds.halfWidth * 2,
      bounds.halfHeight * 2,
      bounds.halfDepth * 2,
    );
    tank = new THREE.LineSegments(
      new THREE.EdgesGeometry(box),
      new THREE.LineBasicMaterial({ color: 0x1d3a4a }),
    );
    box.dispose();
    scene.add(tank);
    tankBounds = bounds;
    fitCamera();
  }

  function fitCamera(): void {
    const bounds = tankBounds;
    if (!bounds) return;
    const halfFov = THREE.MathUtils.degToRad(CAMERA_FOV_DEG / 2);
    const halfExtent = Math.max(bounds.halfHeight, bounds.halfWidth / camera.aspect);
    camera.position.set(0, 0, (halfExtent * FRAME_MARGIN) / Math.tan(halfFov) + bounds.halfDepth);
    camera.lookAt(0, 0, 0);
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
      const a = clamp(alpha, 0, 1);
      const { position: p, prevPosition: q } = world.fish;
      fish.position.set(lerp(q.x, p.x, a), lerp(q.y, p.y, a), lerp(q.z, p.z, a));
      fish.rotation.set(timeSec * 0.3, timeSec * 0.5, 0);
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
    stats,
    dispose() {
      fishGeometry.dispose();
      fishMaterial.dispose();
      if (tank) {
        tank.geometry.dispose();
        tank.material.dispose();
      }
      renderer.dispose();
    },
  };
}
