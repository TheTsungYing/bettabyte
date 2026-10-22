import { describe, expect, it } from 'vitest';
import { causticPattern, grainPattern, toBytes } from './patterns';

const SIZE = 64;

/** Largest jump between neighbouring texels, inside the tile and across its wrap seams. */
function steps(p: Float32Array, size: number): { inside: number; seam: number } {
  const at = (x: number, y: number) => p[y * size + x] ?? 0;
  let inside = 0;
  let seam = 0;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const right = Math.abs(at(x, y) - at((x + 1) % size, y));
      const down = Math.abs(at(x, y) - at(x, (y + 1) % size));
      if (x === size - 1) seam = Math.max(seam, right);
      else inside = Math.max(inside, right);
      if (y === size - 1) seam = Math.max(seam, down);
      else inside = Math.max(inside, down);
    }
  }
  return { inside, seam };
}

describe('caustic pattern', () => {
  const pattern = causticPattern(SIZE, 4, 1);

  it('stays in 0-1 with bright lines and dim cells', () => {
    const values = [...pattern];
    expect(Math.min(...values)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...values)).toBeLessThanOrEqual(1);
    expect(Math.max(...values)).toBeGreaterThan(0.8);
    const mean = values.reduce((a, b) => a + b, 0) / values.length;
    expect(mean).toBeLessThan(0.45);
  });

  it('tiles without a seam', () => {
    const { inside, seam } = steps(pattern, SIZE);
    expect(seam).toBeLessThanOrEqual(inside + 1e-6);
  });

  it('is the same for the same seed', () => {
    expect(causticPattern(SIZE, 4, 1)).toEqual(pattern);
    expect(causticPattern(SIZE, 4, 2)).not.toEqual(pattern);
  });
});

describe('grain pattern', () => {
  const pattern = grainPattern(SIZE, 3);

  it('averages about one half, so far sand keeps its colour', () => {
    const mean = pattern.reduce((a, b) => a + b, 0) / pattern.length;
    expect(mean).toBeGreaterThan(0.45);
    expect(mean).toBeLessThan(0.55);
  });

  it('tiles without a seam', () => {
    const { inside, seam } = steps(pattern, SIZE);
    expect(seam).toBeLessThanOrEqual(inside + 1e-6);
  });
});

describe('toBytes', () => {
  it('maps 0-1 onto 0-255 and clamps', () => {
    expect([...toBytes(new Float32Array([0, 0.5, 1, 2, -1]))]).toEqual([0, 128, 255, 255, 0]);
  });
});
