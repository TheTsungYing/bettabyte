import * as THREE from 'three';
import type { Decor } from '../sim/decor';
import { NEST_BUBBLES, NEST_RADIUS, type Nest } from '../sim/nest';

/** Bubble radius range (BL): small, like the real thing next to a fish. */
const RADIUS_MIN = 0.03;
const RADIUS_MAX = 0.05;
/** The raft heaps up this high (BL) in the middle. */
const MOUND = 0.12;
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));

export interface NestView {
  readonly mesh: THREE.InstancedMesh;
  /** Shows as many bubbles as the nest's size calls for. */
  update(nest: Readonly<Nest>): void;
  dispose(): void;
}

/** A repeatable 0-1 value per bubble, so the raft looks the same every launch. */
function hash(i: number): number {
  const x = Math.sin(i * 12.9898 + 78.233) * 43758.5453;
  return x - Math.floor(x);
}

const dummy = new THREE.Object3D();

/**
 * The bubble nest: one instanced mesh, the bubbles laid out once in a sunflower spiral from the
 * middle outward. A growing nest adds bubbles at the rim; a shrinking one loses them there first,
 * the last one swelling in or shrinking away so the size changes smoothly.
 */
export function createNestView(nest: Readonly<Nest>, decor: Decor, bl: number): NestView {
  const geometry = new THREE.IcosahedronGeometry(1, 1);
  const material = new THREE.MeshPhysicalMaterial({
    color: 0xeef7ff,
    roughness: 0.08,
    transparent: true,
    opacity: 0.5,
    depthWrite: false,
  });
  const mesh = new THREE.InstancedMesh(geometry, material, NEST_BUBBLES);
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.frustumCulled = false;
  // After the water surface, so the bubbles above the waterline are not hidden behind it.
  mesh.renderOrder = 3;

  const radii: number[] = [];
  const spots: THREE.Vector3[] = [];
  const reach = NEST_RADIUS * bl;
  for (let i = 0; i < NEST_BUBBLES; i++) {
    const r = reach * Math.sqrt((i + 0.5) / NEST_BUBBLES);
    const angle = i * GOLDEN_ANGLE;
    const size = (RADIUS_MIN + (RADIUS_MAX - RADIUS_MIN) * hash(i)) * bl;
    const heap = MOUND * bl * (1 - r / reach) ** 2;
    radii.push(size);
    spots.push(
      new THREE.Vector3(
        nest.centre.x + Math.cos(angle) * r,
        decor.surfaceY - 0.3 * size + heap,
        nest.centre.z + Math.sin(angle) * r,
      ),
    );
  }

  function place(i: number, scale: number): void {
    const spot = spots[i] as THREE.Vector3;
    dummy.position.copy(spot);
    dummy.scale.setScalar((radii[i] ?? 0) * scale);
    dummy.updateMatrix();
    mesh.setMatrixAt(i, dummy.matrix);
  }

  for (let i = 0; i < NEST_BUBBLES; i++) place(i, 1);
  mesh.count = 0;
  let edge = -1;

  return {
    mesh,
    update(current) {
      const shown = Math.min(Math.max(current.size, 0), 1) * NEST_BUBBLES;
      const count = Math.ceil(shown);
      const last = count - 1;
      if (last !== edge && edge >= 0 && edge < NEST_BUBBLES) place(edge, 1);
      edge = last;
      if (last >= 0) place(last, Math.max(shown - last, 0.05));
      mesh.count = count;
      mesh.instanceMatrix.needsUpdate = true;
    },
    dispose() {
      geometry.dispose();
      material.dispose();
      mesh.dispose();
    },
  };
}
