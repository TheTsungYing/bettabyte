import { clamp, smoothstep } from '../../sim/math';

/**
 * Procedural fish textures as raw RGBA bytes, so they can be tested without a GPU and shipped
 * without image files. Body textures map u (snout to peduncle) to x and the angle around the
 * body to y; fin textures map rays to x (repeating) and base-to-rim to y.
 */
export interface Pixels {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array;
}

export interface BodyTextures {
  /** Brightness pattern multiplied into the vertex colours. */
  color: Pixels;
  /** R: iridescence, G: roughness, B: metalness (three's map channel conventions). */
  surface: Pixels;
  /** Tangent-space normals from the scale relief. */
  normal: Pixels;
}

/** Scales along the body and around it; matches a betta's roughly 28 lateral-line scales. */
const SCALES_ALONG = 34;
const SCALES_AROUND = 20;
const SCALE_RADIUS = 0.75;
/** Scales start behind the gill cover; the head is smooth skin. */
const SCALES_FROM = 0.26;

const byte = (value: number) => Math.round(clamp(value, 0, 1) * 255);

function hash(i: number, j: number): number {
  let h = Math.imul(i, 374761393) ^ Math.imul(j, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

interface ScaleHit {
  /** Dome height, 1 at the scale centre and 0 at its rim. */
  height: number;
  /** Random per-scale value in [0, 1). */
  id: number;
}

/**
 * Scales overlap like roof tiles: each covers the front of the one behind it, so of all the
 * scale disks containing a point, the front-most is on top and only its rear arc shows.
 */
function scaleAt(u: number, v: number, out: ScaleHit): ScaleHit {
  const x = u * SCALES_ALONG;
  const y = v * SCALES_AROUND;
  out.height = 0;
  out.id = 0;
  for (let i = Math.floor(x) - 1; i <= Math.floor(x) + 1; i++) {
    const shift = (((i % 2) + 2) % 2) * 0.5;
    let best = -1;
    for (let j = Math.floor(y - shift) - 1; j <= Math.floor(y - shift) + 1; j++) {
      const dx = x - (i + 0.5);
      const dy = y - (j + 0.5 + shift);
      const d = Math.hypot(dx, dy) / SCALE_RADIUS;
      if (d < 1 && 1 - d * d > best) {
        best = 1 - d * d;
        out.height = best;
        out.id = hash(i, ((j % SCALES_AROUND) + SCALES_AROUND) % SCALES_AROUND);
      }
    }
    if (best >= 0) return out;
  }
  return out;
}

export function createBodyTextures(width = 512, height = 256): BodyTextures {
  const heights = new Float32Array(width * height);
  const color = new Uint8Array(width * height * 4);
  const surface = new Uint8Array(width * height * 4);
  const hit: ScaleHit = { height: 0, id: 0 };

  for (let py = 0; py < height; py++) {
    const v = (py + 0.5) / height;
    const phi = v * Math.PI * 2;
    for (let px = 0; px < width; px++) {
      const u = (px + 0.5) / width;
      const o = py * width + px;
      scaleAt(u, v, hit);
      const scaly = smoothstep(SCALES_FROM - 0.06, SCALES_FROM + 0.12, u);
      const h = hit.height * scaly;
      heights[o] = h;

      // Bright scale centres, dark rims, and a little scale-to-scale variation.
      const rim = (1 - smoothstep(0, 0.35, hit.height)) * scaly;
      // Low contrast: scales should read as sheen and texture, not as a net.
      let brightness = 0.94 + 0.06 * h - 0.1 * rim + (hit.id - 0.5) * 0.16 * scaly;
      // Gill cover edge: a curve that sweeps forward toward the back and belly.
      const gill = 0.2 + 0.03 * Math.abs(Math.cos(phi));
      brightness *= 1 - 0.25 * Math.exp(-(((u - gill) / 0.008) ** 2));
      // Mouth line on each side of the upturned snout.
      const side = Math.min(Math.abs(phi - 1.2), Math.abs(phi - (Math.PI * 2 - 1.2)));
      if (u < 0.05) brightness *= 1 - 0.7 * Math.exp(-((side / 0.05) ** 2)) * (1 - u / 0.05);

      color[o * 4] = byte(brightness);
      color[o * 4 + 1] = byte(brightness);
      color[o * 4 + 2] = byte(brightness);
      color[o * 4 + 3] = 255;
      surface[o * 4] = byte(0.2 + 0.8 * h * hit.id ** 0.7);
      surface[o * 4 + 1] = byte(lerpTo(0.5, 0.62 - 0.3 * h + 0.2 * rim, scaly));
      surface[o * 4 + 2] = byte(lerpTo(0.2, 0.15 + 0.5 * h, scaly));
      surface[o * 4 + 3] = 255;
    }
  }
  return {
    color: { width, height, data: color },
    surface: { width, height, data: surface },
    normal: { width, height, data: normalsFromHeights(heights, width, height, 1.5) },
  };
}

function lerpTo(from: number, to: number, t: number): number {
  return from + (to - from) * t;
}

/** Central differences, wrapping around the body (y) and clamping along it (x). */
function normalsFromHeights(
  heights: Float32Array,
  width: number,
  height: number,
  strength: number,
): Uint8Array {
  const data = new Uint8Array(width * height * 4);
  const at = (x: number, y: number) =>
    heights[((y + height) % height) * width + clamp(x, 0, width - 1)] ?? 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const dx = (at(x + 1, y) - at(x - 1, y)) * strength;
      const dy = (at(x, y + 1) - at(x, y - 1)) * strength;
      const length = Math.hypot(dx, dy, 1);
      const o = (y * width + x) * 4;
      data[o] = byte(0.5 - (0.5 * dx) / length);
      data[o + 1] = byte(0.5 - (0.5 * dy) / length);
      data[o + 2] = byte(0.5 + 0.5 / length);
      data[o + 3] = 255;
    }
  }
  return data;
}

/** Rays per texture repeat across a fin. */
export const FIN_RAYS_PER_REPEAT = 8;

/**
 * Fin membrane with rays that fork twice on the way to the rim. Bright, opaque rays; dim,
 * see-through membrane between them; alpha is multiplied into the vertex alpha.
 */
export function createFinTexture(width = 256, height = 256): Pixels {
  const data = new Uint8Array(width * height * 4);
  const spacing = 1 / FIN_RAYS_PER_REPEAT;
  for (let py = 0; py < height; py++) {
    const w = (py + 0.5) / height;
    // Branch offsets: one ray, then two, then four, opening gradually.
    const fork1 = 0.22 * smoothstep(0.35, 0.6, w);
    const fork2 = 0.11 * smoothstep(0.65, 0.85, w);
    const thickness = 0.05 * (1 - 0.55 * w);
    for (let px = 0; px < width; px++) {
      const x = (((px + 0.5) / width) % spacing) / spacing - 0.5;
      let distance = Number.POSITIVE_INFINITY;
      for (const a of [-1, 1]) {
        for (const b of [-1, 1]) {
          distance = Math.min(distance, Math.abs(x - a * fork1 - b * fork2));
        }
      }
      const ray = 1 - smoothstep(thickness * 0.5, thickness * 1.6, distance);
      // Faint streaks along the rays, so the membrane is not perfectly even.
      const streak = 0.92 + 0.08 * Math.sin(x * 40 + w * 7);
      const o = (py * width + px) * 4;
      const brightness = (0.9 + 0.15 * ray) * streak;
      data[o] = byte(brightness);
      data[o + 1] = byte(brightness);
      data[o + 2] = byte(brightness);
      data[o + 3] = byte(0.72 + 0.28 * ray);
    }
  }
  return { width, height, data };
}
