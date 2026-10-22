import { describe, expect, it } from 'vitest';
import { DEFAULT_TANK_BOUNDS } from '../sim/world';
import { layoutSpecks, MAX_SPECKS } from './particles';

describe('layoutSpecks', () => {
  const bounds = DEFAULT_TANK_BOUNDS;
  const { positions, seeds } = layoutSpecks(bounds, MAX_SPECKS);

  it('keeps every speck in the water, inside the front glass', () => {
    for (let i = 0; i < MAX_SPECKS; i++) {
      const y = positions[i * 3 + 1] ?? 0;
      const z = positions[i * 3 + 2] ?? 0;
      expect(Math.abs(y)).toBeLessThanOrEqual(bounds.halfHeight);
      expect(z).toBeLessThan(bounds.halfDepth);
    }
  });

  it('spreads them from near the glass to behind the back glass', () => {
    const zs = Array.from({ length: MAX_SPECKS }, (_, i) => positions[i * 3 + 2] ?? 0);
    expect(zs.filter((z) => z > bounds.halfDepth * 0.5).length).toBeGreaterThan(20);
    expect(zs.filter((z) => z < -bounds.halfDepth).length).toBeGreaterThan(20);
  });

  it('is the same every launch, with seeds in 0-1', () => {
    expect(layoutSpecks(bounds, MAX_SPECKS).positions).toEqual(positions);
    for (const s of seeds) {
      expect(s).toBeGreaterThanOrEqual(0);
      expect(s).toBeLessThan(1);
    }
  });
});
