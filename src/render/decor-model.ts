import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import type { Vec3 } from '../sim/vec3';
import {
  type DecorParts,
  LEAF_PARTS,
  type LeafPart,
  type LeafPartName,
  type RhizomeScar,
} from './decor-layout';

/**
 * The decor parts made in Blender (scripts/blender/build_decor.py): leaves, the driftwood with
 * its rhizome and the hammock's suction cup, in the frames docs/decor-model-spec.md gives. Where they go is up to
 * decor-layout.ts.
 */

/** Every part the model must have. */
export const DECOR_PARTS = [...LEAF_PARTS, 'rhizome', 'driftwood', 'cup'] as const;
export type DecorPartName = (typeof DECOR_PARTS)[number];

export interface DecorTextures {
  /** Leaf and rhizome atlas: colour (sRGB) and tangent-space normals. */
  readonly color: THREE.Texture;
  readonly normal: THREE.Texture;
}

export interface DecorModel {
  /**
   * Position, normal and (except the cup) uv; leaves also carry `_sway`, the rhizome `_sand`, the
   * driftwood `_bark`.
   */
  readonly geometries: Readonly<Record<DecorPartName, THREE.BufferGeometry>>;
  readonly parts: DecorParts;
  readonly textures: DecorTextures;
  dispose(): void;
}

type Extras = Readonly<Record<string, unknown>> | undefined;

function numberIn(extras: Extras, key: string, part: string): number {
  const value = extras?.[key];
  if (typeof value !== 'number') throw new Error(`BettaByte: decor part "${part}" has no ${key}`);
  return value;
}

function toPoint(value: unknown): Vec3 | null {
  if (!Array.isArray(value) || value.length !== 3 || value.some((v) => typeof v !== 'number')) {
    return null;
  }
  const [x, y, z] = value as number[];
  return { x: x as number, y: y as number, z: z as number };
}

function pointIn(extras: Extras, key: string, part: string): Vec3 {
  const point = toPoint(extras?.[key]);
  if (!point) throw new Error(`BettaByte: decor part "${part}" has no ${key}`);
  return point;
}

/** A list of lists: polylines of points, or rows of numbers. */
function listsIn<T>(
  extras: Extras,
  key: string,
  part: string,
  item: (v: unknown) => T | null,
): T[][] {
  const value = extras?.[key];
  const lists = Array.isArray(value)
    ? value.map((list) => (Array.isArray(list) ? list.map(item) : null))
    : null;
  if (!lists?.length || lists.some((list) => !list?.length || list.some((v) => v === null))) {
    throw new Error(`BettaByte: decor part "${part}" has no ${key}`);
  }
  return lists as T[][];
}

const toNumber = (v: unknown) => (typeof v === 'number' ? v : null);

/** A leaf scar: [x, y, z, leave x, y, z, share along its run]. */
function toScar(value: unknown): RhizomeScar | null {
  if (!Array.isArray(value) || value.length !== 7 || value.some((v) => typeof v !== 'number')) {
    return null;
  }
  const [x, y, z, lx, ly, lz, along] = value as number[];
  return {
    at: { x: x as number, y: y as number, z: z as number },
    leave: { x: lx as number, y: ly as number, z: lz as number },
    along: along as number,
  };
}

/** What the layout needs from the parts' glTF extras (node custom properties in Blender). */
export function readDecorParts(extrasOf: (part: string) => Extras): DecorParts {
  const leaves = {} as Record<LeafPartName, LeafPart>;
  for (const name of LEAF_PARTS) {
    const extras = extrasOf(name);
    leaves[name] = {
      width: numberIn(extras, 'width', name),
      petioleEnd: pointIn(extras, 'petiole_end', name),
      petioleRadius: numberIn(extras, 'petiole_radius', name),
    };
  }
  const rhizome = extrasOf('rhizome');
  const wood = extrasOf('driftwood');
  const cup = extrasOf('cup');
  return {
    leaves,
    rhizome: {
      paths: listsIn(rhizome, 'paths', 'rhizome', toPoint),
      sand: listsIn(rhizome, 'sand', 'rhizome', toNumber),
      scars: listsIn(rhizome, 'scars', 'rhizome', toScar),
      radius: numberIn(rhizome, 'radius', 'rhizome'),
    },
    wood: {
      spines: listsIn(wood, 'spines', 'driftwood', toPoint),
      radii: listsIn(wood, 'radii', 'driftwood', toNumber),
    },
    cupStemAnchor: pointIn(cup, 'stem_anchor', 'cup'),
    cupStemRadius: numberIn(cup, 'stem_radius', 'cup'),
  };
}

/** The glTF node of `object`: three strips the dots from `name`, the loader keeps the original. */
function node(object: THREE.Object3D): THREE.Object3D | null {
  for (let o: THREE.Object3D | null = object; o; o = o.parent) {
    if (typeof o.userData.name === 'string') return o;
  }
  return null;
}

/** The mesh's geometry in model space, with only what the decor view reads. */
function bake(mesh: THREE.Mesh, part: string): THREE.BufferGeometry {
  const source = mesh.geometry;
  const geometry = new THREE.BufferGeometry();
  for (const name of ['position', 'normal', 'uv', '_sway', '_sand', '_bark']) {
    const attribute = source.getAttribute(name);
    if (attribute) geometry.setAttribute(name, attribute.clone());
    else if (name === 'position' || name === 'normal') {
      throw new Error(`BettaByte: decor part "${part}" has no ${name}`);
    }
  }
  const index = source.getIndex();
  if (index) geometry.setIndex(index.clone());
  geometry.applyMatrix4(mesh.matrixWorld);
  return geometry;
}

/** Turns a loaded glTF scene into the decor parts; the scene itself is no longer needed. */
export function buildDecorModel(scene: THREE.Object3D): DecorModel {
  scene.updateMatrixWorld(true);
  const found = new Map<string, { mesh: THREE.Mesh; node: THREE.Object3D }>();
  scene.traverse((object) => {
    if (!(object instanceof THREE.Mesh)) return;
    const owner = node(object);
    const name = owner?.userData.name as string | undefined;
    if (owner && name && (DECOR_PARTS as readonly string[]).includes(name)) {
      if (found.has(name)) throw new Error(`BettaByte: decor part "${name}" is not one mesh`);
      found.set(name, { mesh: object, node: owner });
    }
  });
  const get = (name: DecorPartName) => {
    const part = found.get(name);
    if (!part) throw new Error(`BettaByte: the decor model has no "${name}"`);
    return part;
  };

  const geometries = {} as Record<DecorPartName, THREE.BufferGeometry>;
  for (const name of DECOR_PARTS) geometries[name] = bake(get(name).mesh, name);

  // Extras are in each part's own frame; carry the points into model space as the vertices are.
  // (Paths and spines stay as they are: the parts sit at the origin, as the spec asks.)
  const parts = readDecorParts((name) => {
    const { node: owner, mesh } = get(name as DecorPartName);
    const extras: Record<string, unknown> = { ...owner.userData };
    for (const key of ['petiole_end', 'stem_anchor']) {
      const value = extras[key];
      if (Array.isArray(value) && value.length === 3) {
        extras[key] = new THREE.Vector3(...(value as [number, number, number]))
          .applyMatrix4(mesh.matrixWorld)
          .toArray();
      }
    }
    return extras;
  });

  const material = get('leaf.a').mesh.material as THREE.MeshStandardMaterial;
  if (!material.map || !material.normalMap) {
    throw new Error('BettaByte: the decor model has no leaf colour or normal texture');
  }
  const textures: DecorTextures = { color: material.map, normal: material.normalMap };

  // Only the textures carry over; the loader's own geometries and materials are dropped.
  for (const { mesh } of found.values()) {
    mesh.geometry.dispose();
    for (const m of [mesh.material].flat()) m.dispose();
  }

  return {
    geometries,
    parts,
    textures,
    dispose() {
      for (const geometry of Object.values(geometries)) geometry.dispose();
      textures.color.dispose();
      textures.normal.dispose();
    },
  };
}

/** Loads and builds the decor model from a .glb URL. */
export async function loadDecorModel(url: string): Promise<DecorModel> {
  const gltf = await new GLTFLoader().loadAsync(url);
  return buildDecorModel(gltf.scene);
}
