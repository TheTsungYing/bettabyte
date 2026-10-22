import { describe, expect, it } from 'vitest';
import { createArtTuning } from '../render/art-tuning';
import { ART_CONTROLS } from './art-controls';

describe('art controls', () => {
  it('every slider starts inside its range and writes back what it reads', () => {
    const art = createArtTuning();
    for (const spec of ART_CONTROLS) {
      if (spec.kind === 'toggle') {
        expect(spec.read(art)).toBe(true);
        spec.write(art, false);
        expect(spec.read(art)).toBe(false);
        continue;
      }
      const value = spec.read(art);
      expect(value, spec.label).toBeGreaterThanOrEqual(spec.min);
      expect(value, spec.label).toBeLessThanOrEqual(spec.max);
      spec.write(art, spec.max);
      expect(spec.read(art)).toBe(spec.max);
    }
  });
});
