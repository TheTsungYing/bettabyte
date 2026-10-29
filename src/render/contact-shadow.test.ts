import { describe, expect, it } from 'vitest';
import { contactFootprint, createContactShadow } from './contact-shadow';

const flat = () => -1;

/** A log lying on the sand along x from -0.3 to 0.3, sampled every 0.03. */
function log(height: number): number[] {
  const points: number[] = [];
  for (let x = -0.3; x <= 0.3; x += 0.03) points.push(x, -1 + height, 0);
  return points;
}

function shadeAt(
  footprint: NonNullable<ReturnType<typeof contactFootprint>>,
  x: number,
  z: number,
) {
  const { shade, columns, rows, minX, minZ, width, depth } = footprint;
  const c = Math.min(columns - 1, Math.floor(((x - minX) / width) * columns));
  const r = Math.min(rows - 1, Math.floor(((z - minZ) / depth) * rows));
  return shade[r * columns + c] ?? 0;
}

describe('contactFootprint', () => {
  it('is darkest along the wood and fades into the sand around it', () => {
    const footprint = contactFootprint(log(0), flat);
    expect(footprint).not.toBeNull();
    if (!footprint) return;
    const under = shadeAt(footprint, 0, 0);
    const beside = shadeAt(footprint, 0, 0.05);
    const away = shadeAt(footprint, 0, 0.14);
    expect(under).toBeGreaterThan(0.9);
    expect(beside).toBeLessThan(under);
    expect(beside).toBeGreaterThan(0.1);
    expect(away).toBeLessThan(0.05);
    // The rim of the grid stays clear, so the sheet's edge never shows.
    const { shade, columns, rows } = footprint;
    for (let c = 0; c < columns; c++) {
      expect(shade[c]).toBeLessThan(0.02);
      expect(shade[(rows - 1) * columns + c]).toBeLessThan(0.02);
    }
  });

  it('ignores parts well above the sand', () => {
    expect(contactFootprint(log(0.3), flat)).toBeNull();
  });

  it('marks a dense mesh no darker than sparse wood', () => {
    const dense: number[] = [];
    for (let i = 0; i < 50; i++) dense.push(0, -1, 0);
    const sparse = contactFootprint([0, -1, 0], flat);
    const many = contactFootprint(dense, flat);
    expect(many?.shade).toEqual(sparse?.shade);
  });

  it('drapes its sheet over the sand', () => {
    const dunes = (x: number, z: number) => -1 + 0.05 * Math.sin(x * 5) + 0.03 * z;
    const mesh = createContactShadow(log(0), dunes);
    expect(mesh).not.toBeNull();
    const position = mesh?.geometry.getAttribute('position');
    if (!position) return;
    for (let i = 0; i < position.count; i++) {
      const lift = position.getY(i) - dunes(position.getX(i), position.getZ(i));
      expect(lift).toBeGreaterThan(0);
      expect(lift).toBeLessThan(0.01);
    }
  });
});
