import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { type FinRayRest, RAY_NODES } from './fin-physics';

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

/**
 * Control rays per long fin, spread evenly along its rim (see FinLayout.along), for the fin
 * physics. The caudal's middle ray sits where its two lobes meet. The pectorals flutter on
 * their own and have none.
 */
export const FIN_RAYS: Readonly<Record<string, number>> = {
  'fin.caudal': 7,
  'fin.anal': 5,
  'fin.dorsal': 5,
  'fin.pelvic.L': 2,
  'fin.pelvic.R': 2,
};

/**
 * How pliant each long fin's rays are (fin-physics.ts FinRayRest.flex): the wide double tail
 * swings furthest and settles last, the narrow pelvic streamers barely move.
 */
export const FIN_FLEX: Readonly<Record<string, number>> = {
  'fin.caudal': 1.45,
  'fin.anal': 1.15,
  'fin.dorsal': 0.9,
  'fin.pelvic.L': 0.8,
  'fin.pelvic.R': 0.8,
};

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
  /** The long fins' control rays at rest, in FIN_ORDER, for the fin physics. */
  readonly finRays: FinRayRest;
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

/** Where each vertex sits on its fin's membrane, for the ripple in the deform shader. */
export interface FinLayout {
  /**
   * Position along the rim, 0-1, from the UV's s, which runs across the rays (see
   * multi_fan_fin in build_betta.py). A fin of several fans stacks them top to bottom, each one
   * mirroring the one above (as the double tail's lobes do: both run outer edge to midline),
   * so the double tail reads as one rim from its top to its bottom, meeting at the midline.
   */
  readonly along: Float32Array;
  /** Gradients of `_fin` and of `along` across the membrane, per model unit (vec3 each). */
  readonly finSlope: Float32Array;
  readonly alongSlope: Float32Array;
}

/** Labels the connected pieces of an indexed mesh: one per fan of a fin. */
function fans(index: ArrayLike<number>, count: number): Int32Array {
  const parent = Int32Array.from({ length: count }, (_, i) => i);
  const root = (i: number): number => {
    let r = i;
    while (parent[r] !== r) r = parent[r] as number;
    for (let j = i; parent[j] !== r; ) {
      const next = parent[j] as number;
      parent[j] = r;
      j = next;
    }
    return r;
  };
  for (let t = 0; t + 2 < index.length; t += 3) {
    const a = root(index[t] as number);
    parent[root(index[t + 1] as number)] = a;
    parent[root(index[t + 2] as number)] = a;
  }
  for (let i = 0; i < count; i++) parent[i] = root(i);
  return parent;
}

/**
 * Lays out a fin's membrane, in model space. `fin` is the `_fin` weight per vertex (0 at the
 * root, 1 at the rim); `index` lists triangles, three vertex indices each.
 */
export function layOutFin(
  position: THREE.BufferAttribute | THREE.InterleavedBufferAttribute,
  uv: THREE.BufferAttribute | THREE.InterleavedBufferAttribute,
  fin: ArrayLike<number>,
  index: ArrayLike<number>,
): FinLayout {
  const count = position.count;
  const piece = fans(index, count);
  const stats = new Map<number, { minS: number; maxS: number; sumY: number; n: number }>();
  for (let i = 0; i < count; i++) {
    const key = piece[i] as number;
    const s = uv.getX(i);
    const entry = stats.get(key) ?? { minS: s, maxS: s, sumY: 0, n: 0 };
    entry.minS = Math.min(entry.minS, s);
    entry.maxS = Math.max(entry.maxS, s);
    entry.sumY += position.getY(i);
    entry.n += 1;
    stats.set(key, entry);
  }
  const order = [...stats.entries()]
    .sort(([, a], [, b]) => b.sumY / b.n - a.sumY / a.n)
    .map(([key]) => key);
  const along = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    const key = piece[i] as number;
    const { minS, maxS } = stats.get(key) as { minS: number; maxS: number };
    const k = order.indexOf(key);
    const t = maxS > minS ? (uv.getX(i) - minS) / (maxS - minS) : 0;
    along[i] = (k + (k % 2 === 0 ? t : 1 - t)) / order.length;
  }

  // Per triangle, the gradient of a value that is linear across it; each vertex takes the
  // area-weighted mean of its triangles'.
  const finSlope = new Float32Array(count * 3);
  const alongSlope = new Float32Array(count * 3);
  const weight = new Float32Array(count);
  const p0 = new THREE.Vector3();
  const e1 = new THREE.Vector3();
  const e2 = new THREE.Vector3();
  const normal = new THREE.Vector3();
  const towardE1 = new THREE.Vector3();
  const towardE2 = new THREE.Vector3();
  const grad = new THREE.Vector3();
  const add = (out: Float32Array, ids: number[], f: ArrayLike<number>, area: number) => {
    const [a, b, c] = ids as [number, number, number];
    const fa = f[a] as number;
    grad
      .copy(towardE1)
      .multiplyScalar((f[b] as number) - fa)
      .addScaledVector(towardE2, (f[c] as number) - fa);
    for (const v of ids) {
      out[v * 3] += grad.x * area;
      out[v * 3 + 1] += grad.y * area;
      out[v * 3 + 2] += grad.z * area;
    }
  };
  for (let t = 0; t + 2 < index.length; t += 3) {
    const ids = [index[t], index[t + 1], index[t + 2]] as number[];
    const [a, b, c] = ids as [number, number, number];
    p0.fromBufferAttribute(position, a);
    e1.fromBufferAttribute(position, b).sub(p0);
    e2.fromBufferAttribute(position, c).sub(p0);
    normal.crossVectors(e1, e2);
    const area2 = normal.lengthSq();
    if (area2 < 1e-16) continue;
    // grad f = ((f1 - f0) (e2 x n) + (f2 - f0) (n x e1)) / |n|^2
    towardE1.crossVectors(e2, normal).divideScalar(area2);
    towardE2.crossVectors(normal, e1).divideScalar(area2);
    const area = Math.sqrt(area2);
    add(finSlope, ids, fin, area);
    add(alongSlope, ids, along, area);
    for (const v of ids) weight[v] += area;
  }
  for (let i = 0; i < count; i++) {
    const w = weight[i] as number;
    if (w === 0) continue;
    for (let j = i * 3; j < i * 3 + 3; j++) {
      finSlope[j] /= w;
      alongSlope[j] /= w;
    }
  }
  return { along, finSlope, alongSlope };
}

/**
 * Samples `count` control rays across a fin, evenly along its rim: RAY_NODES points per ray,
 * evenly from root to rim, read off the mesh line of vertices nearest each ray's position along
 * the rim (both lobes' lines where a double tail meets), and the membrane's normal there.
 */
export function sampleFinRays(
  position: THREE.BufferAttribute | THREE.InterleavedBufferAttribute,
  normal: THREE.BufferAttribute | THREE.InterleavedBufferAttribute,
  fin: ArrayLike<number>,
  along: ArrayLike<number>,
  count: number,
): { nodes: Float32Array; normals: Float32Array } {
  const nodes = new Float32Array(count * RAY_NODES * 3);
  const normals = new Float32Array(count * 3);
  const n = position.count;
  const low = new THREE.Vector3();
  const high = new THREE.Vector3();
  /** Mean position of the line's vertices at fin weight `w`. */
  const at = (line: number[], w: number, out: THREE.Vector3) => {
    out.set(0, 0, 0);
    let k = 0;
    for (const i of line) {
      if (Math.abs((fin[i] as number) - w) > 1e-4) continue;
      out.x += position.getX(i);
      out.y += position.getY(i);
      out.z += position.getZ(i);
      k++;
    }
    return out.divideScalar(Math.max(k, 1));
  };
  for (let r = 0; r < count; r++) {
    const target = count > 1 ? r / (count - 1) : 0;
    let nearest = Number.POSITIVE_INFINITY;
    for (let i = 0; i < n; i++)
      nearest = Math.min(nearest, Math.abs((along[i] as number) - target));
    const line: number[] = [];
    for (let i = 0; i < n; i++) {
      if (Math.abs((along[i] as number) - target) < nearest + 1e-4) line.push(i);
    }
    for (let j = 0; j < RAY_NODES; j++) {
      const w = j / (RAY_NODES - 1);
      let below = Number.NEGATIVE_INFINITY;
      let above = Number.POSITIVE_INFINITY;
      for (const i of line) {
        const f = fin[i] as number;
        if (f <= w + 1e-4) below = Math.max(below, f);
        if (f >= w - 1e-4) above = Math.min(above, f);
      }
      if (!Number.isFinite(below)) below = above;
      if (!Number.isFinite(above)) above = below;
      at(line, below, low);
      at(line, above, high);
      low.lerp(high, above - below > 1e-6 ? (w - below) / (above - below) : 0);
      low.toArray(nodes, (r * RAY_NODES + j) * 3);
    }
    // Either side of the membrane will do; line them up with the first vertex's.
    const first = new THREE.Vector3().fromBufferAttribute(normal, line[0] ?? 0);
    low.set(0, 0, 0);
    for (const i of line) {
      high.fromBufferAttribute(normal, i);
      low.addScaledVector(high, high.dot(first) < 0 ? -1 : 1);
    }
    if (low.lengthSq() < 1e-12) low.set(0, 0, 1);
    low.normalize().toArray(normals, r * 3);
  }
  return { nodes, normals };
}

function triangles(geometry: THREE.BufferGeometry): ArrayLike<number> {
  const index = geometry.getIndex();
  if (index) return index.array;
  return Uint32Array.from({ length: geometry.getAttribute('position').count }, (_, i) => i);
}

/**
 * The mesh's geometry in model space, reduced to what the deform shader reads: position,
 * normal, uv, aFin = (`_fin`, kind, side, position along the rim), the membrane's slopes
 * aFinSlope and aAlongSlope (see FinLayout), aFlare (`_flare`, kept for the gill flare) and
 * aFinRay (none, -1, until rigFin gives the long fins their control rays).
 * Node transforms are baked in, since the shader works on raw positions.
 */
function bake(mesh: THREE.Mesh, role: PartRole): THREE.BufferGeometry {
  const source = mesh.geometry;
  const count = source.getAttribute('position').count;
  const fin = source.getAttribute('_fin');
  const flare = source.getAttribute('_flare');
  const weights = new Float32Array(count);
  const aFlare = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    weights[i] = fin ? fin.getX(i) : 0;
    aFlare[i] = flare ? flare.getX(i) : 0;
  }
  const geometry = new THREE.BufferGeometry();
  for (const name of ['position', 'normal', 'uv']) {
    const attribute = source.getAttribute(name);
    if (!attribute) throw new Error(`BettaByte: fish part "${partName(mesh)}" has no ${name}`);
    geometry.setAttribute(name, attribute.clone());
  }
  const index = source.getIndex();
  if (index) geometry.setIndex(index.clone());
  geometry.applyMatrix4(mesh.matrixWorld);

  const layout = fin
    ? layOutFin(
        geometry.getAttribute('position'),
        geometry.getAttribute('uv'),
        weights,
        triangles(geometry),
      )
    : null;
  const aFin = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) {
    aFin[i * 4] = weights[i] as number;
    aFin[i * 4 + 1] = role.kind;
    aFin[i * 4 + 2] = role.side;
    aFin[i * 4 + 3] = layout ? (layout.along[i] as number) : 0;
  }
  geometry.setAttribute('aFin', new THREE.BufferAttribute(aFin, 4));
  geometry.setAttribute(
    'aFinSlope',
    new THREE.BufferAttribute(layout?.finSlope ?? new Float32Array(count * 3), 3),
  );
  geometry.setAttribute(
    'aAlongSlope',
    new THREE.BufferAttribute(layout?.alongSlope ?? new Float32Array(count * 3), 3),
  );
  geometry.setAttribute('aFlare', new THREE.BufferAttribute(aFlare, 1));
  // No control rays unless rigFin gives some.
  geometry.setAttribute(
    'aFinRay',
    new THREE.BufferAttribute(new Float32Array(count * 3).fill(-1), 3),
  );
  return geometry;
}

/**
 * Samples the baked fin's `count` control rays into `rays` from ray `first` on, and gives each
 * vertex aFinRay = (its place among them, first + along * (count - 1); the last of them;
 * count - 1, rays per unit along), for the shader to blend the two rays either side.
 */
function rigFin(
  geometry: THREE.BufferGeometry,
  first: number,
  count: number,
  flex: number,
  rays: FinRayRest,
) {
  const aFin = geometry.getAttribute('aFin');
  const n = aFin.count;
  const fin = Float32Array.from({ length: n }, (_, i) => aFin.getX(i));
  const along = Float32Array.from({ length: n }, (_, i) => aFin.getW(i));
  const sampled = sampleFinRays(
    geometry.getAttribute('position'),
    geometry.getAttribute('normal'),
    fin,
    along,
    count,
  );
  rays.nodes.set(sampled.nodes, first * RAY_NODES * 3);
  rays.normals.set(sampled.normals, first * 3);
  rays.flex.fill(flex, first, first + count);
  const aFinRay = geometry.getAttribute('aFinRay');
  for (let i = 0; i < n; i++) {
    aFinRay.setXYZ(i, first + (along[i] as number) * (count - 1), first + count - 1, count - 1);
  }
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
  const finParts = FIN_ORDER.flatMap((name) => find(name));
  let rayCount = 0;
  for (const p of finParts) rayCount += FIN_RAYS[p.name] ?? 0;
  const finRays: FinRayRest = {
    rays: rayCount,
    nodes: new Float32Array(rayCount * RAY_NODES * 3),
    normals: new Float32Array(rayCount * 3),
    flex: new Float32Array(rayCount).fill(1),
  };
  let firstRay = 0;
  const fins = merge(
    finParts.map((p) => {
      const geometry = bake(p.mesh, role(p.name));
      const count = FIN_RAYS[p.name] ?? 0;
      if (count > 1) {
        rigFin(geometry, firstRay, count, FIN_FLEX[p.name] ?? 1, finRays);
        firstRay += count;
      }
      return geometry;
    }),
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
    finRays,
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
