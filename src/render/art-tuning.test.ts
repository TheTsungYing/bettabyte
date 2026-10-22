import { describe, expect, it } from 'vitest';
import { createArtTuning, DEFAULT_ART_TUNING, resetArtTuning } from './art-tuning';

describe('art tuning', () => {
  it('starts at the defaults without sharing their objects', () => {
    const art = createArtTuning();
    expect(art).toEqual(DEFAULT_ART_TUNING);
    art.fins.ripple = 2;
    expect(DEFAULT_ART_TUNING.fins.ripple).toBe(1);
  });

  it('resets in place, so readers holding a group see the defaults again', () => {
    const art = createArtTuning();
    const shafts = art.shafts;
    shafts.enabled = false;
    shafts.strength = 0.2;
    resetArtTuning(art);
    expect(art.shafts).toBe(shafts);
    expect(shafts).toEqual(DEFAULT_ART_TUNING.shafts);
  });
});
