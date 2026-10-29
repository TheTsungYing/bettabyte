import * as THREE from 'three';

/** Parts of the plant within this height of the sand darken it, the lowest the most (sim units). */
const CONTACT_HEIGHT = 0.1;
/** Footprint texel size (sim units). */
const CELL = 0.012;
/**
 * Two blurs (sigma, sim units) and their shares: a tight dark line where the wood meets the sand,
 * inside a broad soft hollow, as light from the whole water surface is blocked near the wood.
 */
const CORE_BLUR = 0.015;
const SOFT_BLUR = 0.05;
const CORE_SHARE = 0.55;
/**
 * Share of the densest blurred coverage that counts as fully shaded, so a contact line of sparse
 * wood vertices shades as fully as a dense one.
 */
const FULL = 0.5;
/** How dark the sand gets right under the wood, as alpha over it. */
const DARKNESS = 0.6;
/** The sheet floats this far above the sand, and has this many quads per side to follow it. */
const LIFT = 0.005;
const SEGMENTS = 24;
const MAX_TEXELS = 160;

export interface ContactFootprint {
  /** Shade 0-1, row-major; row 0 lies at `minZ`. */
  readonly shade: Float32Array;
  readonly columns: number;
  readonly rows: number;
  readonly minX: number;
  readonly minZ: number;
  readonly width: number;
  readonly depth: number;
}

/**
 * Where the plant touches or nearly touches the sand, as soft shade on a grid around it: every
 * vertex near the sand marks its texel, the lower the darker, then the marks are blurred so the
 * wood sits in a soft hollow of shade. Null when nothing comes near the sand.
 */
export function contactFootprint(
  positions: ArrayLike<number>,
  floorAt: (x: number, z: number) => number,
): ContactFootprint | null {
  const near: number[] = [];
  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let minZ = Number.POSITIVE_INFINITY;
  let maxZ = Number.NEGATIVE_INFINITY;
  for (let i = 0; i + 2 < positions.length; i += 3) {
    const x = positions[i] ?? 0;
    const y = positions[i + 1] ?? 0;
    const z = positions[i + 2] ?? 0;
    // Buried parts touch the sand fully.
    const height = Math.max(y - floorAt(x, z), 0);
    if (height >= CONTACT_HEIGHT) continue;
    const weight = (1 - height / CONTACT_HEIGHT) ** 2;
    near.push(x, z, weight);
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x);
    minZ = Math.min(minZ, z);
    maxZ = Math.max(maxZ, z);
  }
  if (near.length === 0) return null;
  const pad = 3 * SOFT_BLUR;
  minX -= pad;
  minZ -= pad;
  const width = maxX + pad - minX;
  const depth = maxZ + pad - minZ;
  const columns = Math.min(MAX_TEXELS, Math.ceil(width / CELL));
  const rows = Math.min(MAX_TEXELS, Math.ceil(depth / CELL));
  // Strongest mark per texel: dense leaf meshes must not count for more than sparse wood.
  const marks = new Float32Array(columns * rows);
  for (let i = 0; i < near.length; i += 3) {
    const c = Math.min(columns - 1, Math.floor((((near[i] ?? 0) - minX) / width) * columns));
    const r = Math.min(rows - 1, Math.floor((((near[i + 1] ?? 0) - minZ) / depth) * rows));
    const k = r * columns + c;
    marks[k] = Math.max(marks[k] ?? 0, near[i + 2] ?? 0);
  }
  const cellX = width / columns;
  const cellZ = depth / rows;
  const core = normalized(blur(marks, columns, rows, CORE_BLUR / cellX, CORE_BLUR / cellZ));
  const soft = normalized(blur(marks, columns, rows, SOFT_BLUR / cellX, SOFT_BLUR / cellZ));
  const shade = new Float32Array(columns * rows);
  for (let i = 0; i < shade.length; i++) {
    shade[i] = CORE_SHARE * (core[i] ?? 0) + (1 - CORE_SHARE) * (soft[i] ?? 0);
  }
  return { shade, columns, rows, minX, minZ, width, depth };
}

/** Scales so that FULL of the peak and above reads 1. */
function normalized(values: Float32Array): Float32Array {
  let peak = 0;
  for (const v of values) peak = Math.max(peak, v);
  if (peak === 0) return values;
  for (let i = 0; i < values.length; i++) values[i] = Math.min(1, (values[i] ?? 0) / (FULL * peak));
  return values;
}

/** Separable gaussian blur; `sx` and `sy` are sigmas in texels. Past the edges counts as 0. */
function blur(src: Float32Array, columns: number, rows: number, sx: number, sy: number) {
  const kernel = (sigma: number) => {
    const radius = Math.ceil(3 * sigma);
    const weights: number[] = [];
    let sum = 0;
    for (let i = -radius; i <= radius; i++) {
      const w = Math.exp(-((i / sigma) ** 2) / 2);
      weights.push(w);
      sum += w;
    }
    return { radius, weights: weights.map((w) => w / sum) };
  };
  const pass = (input: Float32Array, step: number, length: number, sigma: number) => {
    const { radius, weights } = kernel(sigma);
    const output = new Float32Array(input.length);
    for (let i = 0; i < input.length; i++) {
      const along = step === 1 ? i % columns : Math.floor(i / columns);
      let sum = 0;
      for (let d = -radius; d <= radius; d++) {
        const j = along + d;
        if (j < 0 || j >= length) continue;
        sum += (weights[d + radius] ?? 0) * (input[i + d * step] ?? 0);
      }
      output[i] = sum;
    }
    return output;
  };
  return pass(pass(src, 1, columns, sx), columns, rows, sy);
}

/**
 * A soft dark sheet draped on the sand under the plant, so the wood and rhizome sit in the sand
 * instead of on it. Black blended over the sand: it darkens the caustics there too, as the wood
 * would block them, and fog fades it with the sand behind.
 */
export function createContactShadow(
  positions: ArrayLike<number>,
  floorAt: (x: number, z: number) => number,
): THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial> | null {
  const footprint = contactFootprint(positions, floorAt);
  if (!footprint) return null;
  const { shade, columns, rows, minX, minZ, width, depth } = footprint;
  // alphaMap reads green.
  const bytes = new Uint8Array(columns * rows * 4);
  for (let i = 0; i < shade.length; i++) {
    const v = Math.round((shade[i] ?? 0) * 255);
    bytes.fill(v, i * 4, i * 4 + 4);
  }
  const texture = new THREE.DataTexture(bytes, columns, rows);
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearFilter;
  texture.needsUpdate = true;

  const geometry = new THREE.PlaneGeometry(width, depth, SEGMENTS, SEGMENTS);
  geometry.rotateX(-Math.PI / 2);
  geometry.translate(minX + width / 2, 0, minZ + depth / 2);
  const position = geometry.getAttribute('position');
  const uv = geometry.getAttribute('uv');
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i);
    const z = position.getZ(i);
    position.setY(i, floorAt(x, z) + LIFT);
    // Row 0 of the footprint lies at minZ.
    uv.setXY(i, (x - minX) / width, (z - minZ) / depth);
  }
  geometry.computeBoundingSphere();

  const material = new THREE.MeshBasicMaterial({
    color: 0x000000,
    alphaMap: texture,
    opacity: DARKNESS,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  return new THREE.Mesh(geometry, material);
}
