import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/**
 * The fish model made in Blender (scripts/blender/build_betta.py), turned into the three meshes
 * the deform shader animates. Model space follows docs/fish-model-spec.md: head +x, back +y,
 * the fish's right +z, one unit per body length, snout at x = +0.4.
 */

/** Where the sim position sits along the body: body coordinate u = FISH_PIVOT - x. */
export const FISH_PIVOT = 0.4;

/** `aFin.y`: which part a vertex belongs to; the deform shader animates each kind differently. */
export const FinKind = {
  body: 0,
  /** Dorsal, anal and caudal: follow the body wave, trailing behind it. */
  median: 1,
  pectoral: 2,
  pelvic: 3,
  /** Gill covers and the gill membrane: ride with the body until the flare is animated. */
  gillCover: 4,
  gillMembrane: 5,
} as const;

export interface PartRole {
  readonly kind: number;
  /** -1 for the fish's left (-z), +1 for its right, 0 on the midline. */
  readonly side: number;
}

/** Parts on the midline, named as is. */
const SINGLE_PARTS: Readonly<Record<string, number>> = {
  body: FinKind.body,
  'fin.caudal': FinKind.median,
  'fin.dorsal': FinKind.median,
  'fin.anal': FinKind.median,
  'gill.membrane': FinKind.gillMembrane,
};
/** Parts in pairs, named with a `.L` or `.R` suffix. */
const PAIRED_PARTS: Readonly<Record<string, number>> = {
  eye: FinKind.body,
  'fin.pectoral': FinKind.pectoral,
  'fin.pelvic': FinKind.pelvic,
  gill: FinKind.gillCover,
};

/** How the deform shader treats the model object `name`, or null if the fish has no such part. */
export function partRole(name: string): PartRole | null {
  const single = SINGLE_PARTS[name];
  if (single !== undefined) return { kind: single, side: 0 };
  const paired = /^(.*)\.([LR])$/.exec(name);
  const kind = paired?.[1] === undefined ? undefined : PAIRED_PARTS[paired[1]];
  if (kind === undefined) return null;
  return { kind, side: paired?.[2] === 'L' ? -1 : 1 };
}

/**
 * Fins draw in this order inside their one mesh. They write no depth, so later ones show over
 * earlier ones: the dorsal and anal trailing lobes lie over the caudal, and the red rims are
 * nearly opaque, so an unsettled order would flicker where fins overlap.
 */
export const FIN_ORDER = [
  'fin.caudal',
  'fin.anal',
  'fin.dorsal',
  'fin.pelvic.L',
  'fin.pelvic.R',
  'fin.pectoral.L',
  'fin.pectoral.R',
] as const;

/** The body's material on the tail cap: fin texture at the caudal's UVs, drawn opaque. */
const FIN_ROOT_MATERIAL = 'betta.fin.root';

export interface FishTextures {
  readonly bodyColor: THREE.Texture;
  /** R: where iridescence may show, G: roughness, B: metalness (three's channel layout). */
  readonly bodySurface: THREE.Texture;
  readonly bodyNormal: THREE.Texture;
  /** Fin colour and alpha; tiles across the rays (s), root to rim along t. */
  readonly fin: THREE.Texture;
}

export interface FishModel {
  /**
   * Body, gill covers and gill membrane in group 0 (body material); the tail cap over the
   * caudal's root in group 1, which takes the fin texture.
   */
  readonly body: THREE.BufferGeometry;
  readonly eyes: THREE.BufferGeometry;
  /** Every fin, in FIN_ORDER. */
  readonly fins: THREE.BufferGeometry;
  readonly textures: FishTextures;
  /** Where the pectoral fins hinge, for the +z fin; the other mirrors it. */
  readonly pectoralHinge: THREE.Vector3;
  dispose(): void;
}

interface Part {
  readonly name: string;
  readonly mesh: THREE.Mesh;
}

/** glTF node names; three strips the dots from `name`, the loader keeps the original here. */
function partName(object: THREE.Object3D): string | null {
  for (let o: THREE.Object3D | null = object; o; o = o.parent) {
    const name: unknown = o.userData.name;
    if (typeof name === 'string') return name;
  }
  return null;
}

function materialName(mesh: THREE.Mesh): string {
  return Array.isArray(mesh.material) ? '' : mesh.material.name;
}

/**
 * The mesh's geometry in model space, reduced to what the deform shader reads: position,
 * normal, uv, aFin = (`_fin`, kind, side) and aFlare (`_flare`, kept for the gill flare).
 * Node transforms are baked in, since the shader works on raw positions.
 */
function bake(mesh: THREE.Mesh, role: PartRole): THREE.BufferGeometry {
  const source = mesh.geometry;
  const count = source.getAttribute('position').count;
  const fin = source.getAttribute('_fin');
  const flare = source.getAttribute('_flare');
  const aFin = new Float32Array(count * 3);
  const aFlare = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    aFin[i * 3] = fin ? fin.getX(i) : 0;
    aFin[i * 3 + 1] = role.kind;
    aFin[i * 3 + 2] = role.side;
    aFlare[i] = flare ? flare.getX(i) : 0;
  }
  const geometry = new THREE.BufferGeometry();
  for (const name of ['position', 'normal', 'uv']) {
    const attribute = source.getAttribute(name);
    if (!attribute) throw new Error(`BettaByte: fish part "${partName(mesh)}" has no ${name}`);
    geometry.setAttribute(name, attribute.clone());
  }
  geometry.setAttribute('aFin', new THREE.BufferAttribute(aFin, 3));
  geometry.setAttribute('aFlare', new THREE.BufferAttribute(aFlare, 1));
  const index = source.getIndex();
  if (index) geometry.setIndex(index.clone());
  geometry.applyMatrix4(mesh.matrixWorld);
  return geometry;
}

function merge(geometries: THREE.BufferGeometry[], what: string): THREE.BufferGeometry {
  const merged = mergeGeometries(geometries);
  if (!merged) throw new Error(`BettaByte: could not merge the fish ${what}`);
  for (const geometry of geometries) geometry.dispose();
  // The deform shader moves vertices well outside the rest pose; never cull the fish.
  merged.boundingSphere = new THREE.Sphere(new THREE.Vector3(-0.3, 0, 0), 2);
  return merged;
}

function indexCount(geometry: THREE.BufferGeometry): number {
  return geometry.getIndex()?.count ?? geometry.getAttribute('position').count;
}

function texture(map: THREE.Texture | null | undefined, what: string): THREE.Texture {
  if (!map) throw new Error(`BettaByte: the fish model has no ${what} texture`);
  return map;
}

/** Turns a loaded glTF scene into the fish's meshes; the scene itself is no longer needed. */
export function buildFishModel(scene: THREE.Object3D): FishModel {
  scene.updateMatrixWorld(true);
  const parts: Part[] = [];
  scene.traverse((object) => {
    if (!(object instanceof THREE.Mesh)) return;
    const name = partName(object);
    if (name !== null && partRole(name)) parts.push({ name, mesh: object });
  });
  const find = (name: string) => {
    const found = parts.filter((p) => p.name === name);
    if (found.length === 0) throw new Error(`BettaByte: the fish model has no "${name}"`);
    return found;
  };
  const role = (name: string) => partRole(name) as PartRole;

  const bodyParts = find('body');
  const cap = bodyParts.filter((p) => materialName(p.mesh) === FIN_ROOT_MATERIAL);
  const skin = [
    ...bodyParts.filter((p) => !cap.includes(p)),
    ...find('gill.L'),
    ...find('gill.R'),
    ...find('gill.membrane'),
  ];
  const skinGeometry = merge(
    skin.map((p) => bake(p.mesh, role(p.name))),
    'body',
  );
  const capGeometries = cap.map((p) => bake(p.mesh, role(p.name)));
  const skinCount = indexCount(skinGeometry);
  const body = capGeometries.length
    ? merge([skinGeometry, ...capGeometries], 'body')
    : skinGeometry;
  body.clearGroups();
  body.addGroup(0, skinCount, 0);
  if (capGeometries.length) body.addGroup(skinCount, indexCount(body) - skinCount, 1);

  const eyes = merge(
    [...find('eye.L'), ...find('eye.R')].map((p) => bake(p.mesh, role(p.name))),
    'eyes',
  );
  const fins = merge(
    FIN_ORDER.flatMap((name) => find(name)).map((p) => bake(p.mesh, role(p.name))),
    'fins',
  );

  const pectoral = find('fin.pectoral.R')[0] as Part;
  const pectoralHinge = pectoral.mesh.getWorldPosition(new THREE.Vector3());

  const skinMaterial = (bodyParts.find((p) => !cap.includes(p)) as Part).mesh
    .material as THREE.MeshStandardMaterial;
  const finMaterial = (find('fin.caudal')[0] as Part).mesh.material as THREE.MeshStandardMaterial;
  const textures: FishTextures = {
    bodyColor: texture(skinMaterial.map, 'body colour'),
    bodySurface: texture(skinMaterial.roughnessMap, 'body roughness/metalness'),
    bodyNormal: texture(skinMaterial.normalMap, 'body normal'),
    fin: texture(finMaterial.map, 'fin'),
  };
  // The fin texture repeats across the rays only; root to rim it must clamp.
  textures.fin.wrapT = THREE.ClampToEdgeWrapping;
  textures.fin.needsUpdate = true;

  // Only the textures carry over; the loader's own geometries and materials are dropped.
  for (const { mesh } of parts) {
    mesh.geometry.dispose();
    for (const material of [mesh.material].flat()) material.dispose();
  }

  return {
    body,
    eyes,
    fins,
    textures,
    pectoralHinge,
    dispose() {
      for (const geometry of [body, eyes, fins]) geometry.dispose();
      for (const map of Object.values(textures)) map.dispose();
    },
  };
}

/** Loads and builds the fish model from a .glb URL. */
export async function loadFishModel(url: string): Promise<FishModel> {
  const gltf = await new GLTFLoader().loadAsync(url);
  return buildFishModel(gltf.scene);
}
