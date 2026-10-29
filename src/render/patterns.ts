import { createRng } from '../sim/rng';

/**
 * Small tileable greyscale patterns made at startup, so no image ships for them. Values are
 * 0-1, row-major, `size` x `size`, and wrap seamlessly in both directions.
 */

const wrap = (i: number, n: number) => ((i % n) + n) % n;

/** Caustic warp: cycles per cell along x and y, and amplitude in cells. */
const WARP_WAVES: readonly (readonly [number, number, number])[] = [
  [0.75, 0.25, 0.16],
  [0.5, 1.0, 0.12],
  [1.5, 0.75, 0.06],
];

/**
 * The light network a rippling surface casts on the floor: bright lines along the borders of
 * irregular cells (Worley F2 - F1), dim inside, each border segment a little brighter or dimmer
 * than its neighbours. The cells are looked up through a smooth warp, so the borders bend like
 * light focused by waves instead of running straight like cracks in dried mud. The shader warps
 * it again over time so the lines writhe.
 */
export function causticPattern(size: number, cells: number, seed: number): Float32Array {
  const rng = createRng(seed);
  const points = new Float32Array(cells * cells * 2);
  for (let i = 0; i < cells * cells; i++) {
    points[i * 2] = 0.15 + 0.7 * rng();
    points[i * 2 + 1] = 0.15 + 0.7 * rng();
  }
  // Waves of about one cell, each a whole number of cycles across the tile so the warp tiles too.
  const waves = WARP_WAVES.map(([fx, fy, amp]) => ({
    kx: (2 * Math.PI * Math.max(1, Math.round(cells * fx))) / cells,
    ky: (2 * Math.PI * Math.round(cells * fy)) / cells,
    amp,
    px: rng() * 2 * Math.PI,
    py: rng() * 2 * Math.PI,
  }));
  // Brightness of the border between two cells: the same from either side.
  const edgeGain = (a: number, b: number) => {
    const lo = Math.min(a, b);
    const hi = Math.max(a, b);
    const h = Math.sin(lo * 12.9898 + hi * 78.233) * 43758.5453;
    return 0.55 + 0.45 * (h - Math.floor(h));
  };
  const out = new Float32Array(size * size);
  const perCell = size / cells;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let cx = (x + 0.5) / perCell;
      let cy = (y + 0.5) / perCell;
      let wx = 0;
      let wy = 0;
      for (const w of waves) {
        wx += w.amp * Math.sin(w.kx * cx + w.ky * cy + w.px);
        // The y warp runs across the x one, so the bends are not all parallel.
        wy += w.amp * Math.sin(w.ky * cx + w.kx * cy + w.py);
      }
      cx += wx;
      cy += wy;
      const ix = Math.floor(cx);
      const iy = Math.floor(cy);
      let f1 = Number.POSITIVE_INFINITY;
      let f2 = Number.POSITIVE_INFINITY;
      let k1 = 0;
      let k2 = 0;
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          const k = wrap(iy + dy, cells) * cells + wrap(ix + dx, cells);
          const px = ix + dx + (points[k * 2] ?? 0);
          const py = iy + dy + (points[k * 2 + 1] ?? 0);
          const d = Math.hypot(px - cx, py - cy);
          if (d < f1) {
            f2 = f1;
            k2 = k1;
            f1 = d;
            k1 = k;
          } else if (d < f2) {
            f2 = d;
            k2 = k;
          }
        }
      }
      const edge = f2 - f1;
      // A thin bright core inside a softer halo, as focused light looks.
      const profile =
        0.7 * Math.exp(-((edge / 0.075) ** 2)) + 0.3 * Math.exp(-((edge / 0.18) ** 2));
      const line = profile * edgeGain(k1, k2);
      // A faint glow fills the cells, brightest near their borders.
      out[y * size + x] = Math.min(1, 0.85 * line + 0.15 * (1 - Math.min(edge / 0.6, 1)));
    }
  }
  return out;
}

/**
 * Sand grains: per-texel speckle over a softer mottle, averaging 0.5 so that far away, where the
 * mipmaps blend it, the sand keeps its colour.
 */
export function grainPattern(size: number, seed: number): Float32Array {
  const rng = createRng(seed);
  const speckle = new Float32Array(size * size);
  for (let i = 0; i < speckle.length; i++) speckle[i] = rng();
  // Mottle: value noise on a coarse grid that divides the tile, so it wraps.
  const grid = 16;
  const lattice = new Float32Array(grid * grid);
  for (let i = 0; i < lattice.length; i++) lattice[i] = rng();
  const smooth = (t: number) => t * t * (3 - 2 * t);
  const out = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      // One grain is a couple of texels across: blur the speckle with its neighbours.
      let grain = 0;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const w = dx === 0 && dy === 0 ? 0.4 : dx === 0 || dy === 0 ? 0.1 : 0.05;
          grain += w * (speckle[wrap(y + dy, size) * size + wrap(x + dx, size)] ?? 0);
        }
      }
      const gx = (x / size) * grid;
      const gy = (y / size) * grid;
      const x0 = Math.floor(gx);
      const y0 = Math.floor(gy);
      const tx = smooth(gx - x0);
      const ty = smooth(gy - y0);
      const at = (i: number, j: number) => lattice[wrap(j, grid) * grid + wrap(i, grid)] ?? 0;
      const top = at(x0, y0) + (at(x0 + 1, y0) - at(x0, y0)) * tx;
      const bottom = at(x0, y0 + 1) + (at(x0 + 1, y0 + 1) - at(x0, y0 + 1)) * tx;
      const mottle = top + (bottom - top) * ty;
      // The 3x3 blur pulls the speckle toward 0.5, so stretch it back out.
      const value = 0.5 + 1.8 * (grain - 0.5) * 0.7 + (mottle - 0.5) * 0.3;
      out[y * size + x] = Math.min(1, Math.max(0, value));
    }
  }
  return out;
}

/** Packs a 0-1 pattern into bytes for an 8-bit texture. */
export function toBytes(pattern: Float32Array): Uint8Array {
  const bytes = new Uint8Array(pattern.length);
  for (let i = 0; i < pattern.length; i++) {
    bytes[i] = Math.round(Math.min(1, Math.max(0, pattern[i] ?? 0)) * 255);
  }
  return bytes;
}
