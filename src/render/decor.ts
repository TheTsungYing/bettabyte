import * as THREE from 'three';
import type { Decor, Leaf } from '../sim/decor';
import type { TankBounds } from '../sim/world';

/** Leaf blade resolution: along the length and across. */
const ALONG = 12;
const ACROSS = 4;
const LEAF_DARK = new THREE.Color(0x1f4a24);
const LEAF_LIGHT = new THREE.Color(0x3f7a3a);
const MIDRIB = new THREE.Color(0x6c9a55);
const STEM = new THREE.Color(0x2f4a26);
const STEM_RADIUS = 0.006;
const STEM_SIDES = 6;

export interface DecorView {
  readonly group: THREE.Group;
  dispose(): void;
}

const along = new THREE.Vector3();
const across = new THREE.Vector3();
const up = new THREE.Vector3();
const point = new THREE.Vector3();
const color = new THREE.Color();

/** Unit vector a leaf points along (yaw about +y, pitch tipping the end up). */
function leafAxis(leaf: Leaf, out: THREE.Vector3): THREE.Vector3 {
  const c = Math.cos(leaf.pitch);
  return out.set(c * Math.cos(leaf.yaw), Math.sin(leaf.pitch), -c * Math.sin(leaf.yaw));
}

/** End of the blade where its stalk joins: toward `toward` (the plant's root or the cup). */
export function leafBase(
  leaf: Leaf,
  toward: Readonly<THREE.Vector3>,
  out: THREE.Vector3,
): THREE.Vector3 {
  leafAxis(leaf, along);
  const half = leaf.length / 2;
  const ax = leaf.center.x + along.x * half;
  const ay = leaf.center.y + along.y * half;
  const az = leaf.center.z + along.z * half;
  const bx = leaf.center.x - along.x * half;
  const by = leaf.center.y - along.y * half;
  const bz = leaf.center.z - along.z * half;
  const da = (ax - toward.x) ** 2 + (ay - toward.y) ** 2 + (az - toward.z) ** 2;
  const db = (bx - toward.x) ** 2 + (by - toward.y) ** 2 + (bz - toward.z) ** 2;
  return da < db ? out.set(ax, ay, az) : out.set(bx, by, bz);
}

/** Appends one broad leaf (pointed oval, edges curling down, a paler midrib) to the buffers. */
function addLeaf(leaf: Leaf, positions: number[], colors: number[], indices: number[]): void {
  leafAxis(leaf, along);
  // Across the blade: horizontal, perpendicular to the axis; the blade's normal is up-ish.
  across.set(Math.sin(leaf.yaw), 0, Math.cos(leaf.yaw));
  up.crossVectors(across, along).normalize();
  const first = positions.length / 3;
  for (let i = 0; i <= ALONG; i++) {
    const u = i / ALONG;
    // Pointed at both ends, widest a little past the middle.
    const halfWidth = (leaf.width / 2) * Math.sin(Math.PI * u) ** 0.75 * (0.85 + 0.3 * u);
    // The blade arches along its length.
    const arch = 0.08 * leaf.length * Math.sin(Math.PI * u);
    for (let j = 0; j <= ACROSS; j++) {
      const v = (j / ACROSS) * 2 - 1;
      const droop = 0.18 * leaf.width * v * v;
      point
        .copy(leaf.center as THREE.Vector3)
        .addScaledVector(along, (u - 0.5) * leaf.length)
        .addScaledVector(across, v * halfWidth)
        .addScaledVector(up, arch - droop);
      positions.push(point.x, point.y, point.z);
      color.copy(LEAF_DARK).lerp(LEAF_LIGHT, 0.35 + 0.4 * u * (1 - Math.abs(v)));
      if (j === ACROSS / 2) color.lerp(MIDRIB, 0.5);
      colors.push(color.r, color.g, color.b);
    }
  }
  const row = ACROSS + 1;
  for (let i = 0; i < ALONG; i++) {
    for (let j = 0; j < ACROSS; j++) {
      const a = first + i * row + j;
      indices.push(a, a + row, a + 1, a + 1, a + row, a + row + 1);
    }
  }
}

/** Appends a thin tube from `from` to `to`, bowed a little, to the buffers. */
function addStem(
  from: Readonly<THREE.Vector3>,
  to: Readonly<THREE.Vector3>,
  positions: number[],
  colors: number[],
  indices: number[],
): void {
  const segments = 6;
  const first = positions.length / 3;
  const direction = new THREE.Vector3().subVectors(to, from);
  const length = direction.length();
  direction.normalize();
  const side = new THREE.Vector3(0, 0, 1).cross(direction);
  if (side.lengthSq() < 1e-6) side.set(1, 0, 0);
  side.normalize();
  const other = new THREE.Vector3().crossVectors(direction, side);
  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    const centre = new THREE.Vector3()
      .lerpVectors(from, to, t)
      .addScaledVector(side, 0.06 * length * Math.sin(Math.PI * t));
    const radius = STEM_RADIUS * (1.2 - 0.5 * t);
    for (let k = 0; k < STEM_SIDES; k++) {
      const angle = (k / STEM_SIDES) * Math.PI * 2;
      point
        .copy(centre)
        .addScaledVector(side, Math.cos(angle) * radius)
        .addScaledVector(other, Math.sin(angle) * radius);
      positions.push(point.x, point.y, point.z);
      colors.push(STEM.r, STEM.g, STEM.b);
    }
  }
  for (let i = 0; i < segments; i++) {
    for (let k = 0; k < STEM_SIDES; k++) {
      const a = first + i * STEM_SIDES + k;
      const b = first + i * STEM_SIDES + ((k + 1) % STEM_SIDES);
      indices.push(a, a + STEM_SIDES, b, b, a + STEM_SIDES, b + STEM_SIDES);
    }
  }
}

function geometryOf(
  positions: number[],
  colors: number[],
  indices: number[],
): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

/**
 * The plant clump and the hammock leaf, built once from the sim's layout so the fish lies
 * exactly on the leaves it perches on. One mesh for every leaf and stalk, one for the cup.
 */
export function createDecorView(decor: Decor, bounds: TankBounds): DecorView {
  const positions: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];
  const root = new THREE.Vector3(decor.plant.base.x, decor.plant.base.y, decor.plant.base.z);
  const base = new THREE.Vector3();
  for (const leaf of decor.plant.leaves) {
    addLeaf(leaf, positions, colors, indices);
    leafBase(leaf, root, base);
    // Stalks rise from a spread of points around the root, not one pin.
    const foot = root
      .clone()
      .add(new THREE.Vector3((base.x - root.x) * 0.25, 0.02, (base.z - root.z) * 0.25));
    addStem(foot, base, positions, colors, indices);
  }
  const { mount, leaf: hammock } = decor.hammock;
  const cup = new THREE.Vector3(mount.x, mount.y, mount.z);
  addLeaf(hammock, positions, colors, indices);
  leafBase(hammock, cup, base);
  addStem(cup.clone().add(new THREE.Vector3(-0.012, 0, 0)), base, positions, colors, indices);

  const leafMaterial = new THREE.MeshStandardMaterial({
    vertexColors: true,
    side: THREE.DoubleSide,
    roughness: 0.65,
    metalness: 0,
  });
  const plant = new THREE.Mesh(geometryOf(positions, colors, indices), leafMaterial);

  // The suction cup: a small, half-clear disc pressed to the right glass.
  const cupGeometry = new THREE.CylinderGeometry(0.022, 0.026, 0.01, 16);
  cupGeometry.rotateZ(Math.PI / 2);
  const cupMaterial = new THREE.MeshStandardMaterial({
    color: 0xc8d4d0,
    roughness: 0.3,
    transparent: true,
    opacity: 0.55,
    depthWrite: false,
  });
  const cupMesh = new THREE.Mesh(cupGeometry, cupMaterial);
  cupMesh.position.set(bounds.halfWidth - 0.006, mount.y, mount.z);

  const group = new THREE.Group();
  group.add(plant, cupMesh);
  return {
    group,
    dispose() {
      plant.geometry.dispose();
      leafMaterial.dispose();
      cupGeometry.dispose();
      cupMaterial.dispose();
    },
  };
}
