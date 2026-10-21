import { describe, expect, it } from 'vitest';
import { createKinematics, type Kinematics } from './locomotion';
import { createPerception, type Perception, stepPerception } from './perception';
import { createRng } from './rng';
import { DEFAULT_MIND_TUNING as M, DEFAULT_FISH_TUNING as T } from './tuning';
import { vec3 } from './vec3';

const DT = 0.1;
const BL = T.bodyLength;

/** Fish at the origin facing +x. */
function fishAtOrigin(): Kinematics {
  return createKinematics(vec3(), 0);
}

function sense(
  p: Perception,
  body: Kinematics,
  x: number,
  z: number,
  travel = 0,
  rng = createRng(1),
): Perception {
  stepPerception(p, { pointer: vec3(x, 0, z), pointerTravel: travel }, body, T, M, rng, DT);
  return p;
}

describe('vision', () => {
  it('sees a moving pointer in front and to the sides, not straight behind', () => {
    const body = fishAtOrigin();
    expect(sense(createPerception(), body, 1, 0, 0.05).sense).toBe('seen');
    expect(sense(createPerception(), body, 0, 1, 0.05).sense).toBe('seen');
    // 140 degrees off the nose: still in view.
    const a = (140 * Math.PI) / 180;
    expect(sense(createPerception(), body, Math.cos(a), Math.sin(a), 0.05).sense).toBe('seen');
    // Blind spot: within 30 degrees of straight behind.
    const b = (165 * Math.PI) / 180;
    const behind = sense(createPerception(), body, Math.cos(b), Math.sin(b), 0.05);
    expect(behind.inView).toBe(false);
    expect(behind.sense).toBe('none');
  });

  it('treats a pointer still for longer than the timeout as gone', () => {
    const body = fishAtOrigin();
    const p = sense(createPerception(), body, 1, 0, 0.05);
    const ticks = Math.round(M.stillTimeout / DT);
    for (let i = 0; i < ticks - 1; i++) sense(p, body, 1, 0, 0);
    expect(p.sense).toBe('seen');
    sense(p, body, 1, 0, 0);
    expect(p.present).toBe(false);
    expect(p.sense).toBe('none');
    expect(p.senseChanged).toBe(true);
  });
});

describe('lateral line', () => {
  const behind = (distanceBl: number) => -distanceBl * BL;
  const fast = 12 * BL * DT;

  it('feels fast motion close behind, but not slow or distant motion', () => {
    const body = fishAtOrigin();
    expect(sense(createPerception(), body, behind(1.5), 0, fast).sense).toBe('felt');
    expect(sense(createPerception(), body, behind(1.5), 0, 1 * BL * DT).sense).toBe('none');
    const far = behind(M.lateralRange + 0.5);
    expect(sense(createPerception(), body, far, 0, fast).sense).toBe('none');
  });

  it('places a felt disturbance only roughly', () => {
    const body = fishAtOrigin();
    for (let seed = 1; seed < 20; seed++) {
      const p = sense(createPerception(), body, behind(2), 0, fast, createRng(seed));
      // Angle of the estimate away from straight behind (-x).
      const error = Math.atan2(p.source.z, -p.source.x);
      expect(Math.abs(error)).toBeLessThanOrEqual(M.lateralBlur + 1e-9);
      expect(Math.hypot(p.source.x, p.source.z)).toBeCloseTo(2 * BL);
    }
  });

  it('is alarmed by sudden motion, less so once the pointer keeps it up', () => {
    const body = fishAtOrigin();
    const p = createPerception();
    const first = sense(p, body, behind(1.5), 0, fast).stimulus;
    let later = 0;
    for (let i = 0; i < 50; i++) {
      later = sense(p, body, behind(i % 2 === 0 ? 1.6 : 1.5), 0, fast).stimulus;
    }
    expect(first).toBeGreaterThan(M.startleThreshold);
    expect(later).toBeLessThan(first * 0.3);
  });
});

describe('last known position', () => {
  it('remembers where the pointer was seen and fades with the half-life', () => {
    const body = fishAtOrigin();
    const rng = createRng(1);
    const p = sense(createPerception(), body, 1, 0.2, 0.05);
    expect(p.lastKnownConfidence).toBe(1);
    const ticks = Math.round(M.lastKnownHalfLife / DT);
    for (let i = 0; i < ticks; i++) {
      stepPerception(p, { pointer: null, pointerTravel: 0 }, body, T, M, rng, DT);
    }
    expect(p.sense).toBe('none');
    expect(p.lastKnownConfidence).toBeCloseTo(0.5, 2);
    expect(p.lastKnown).toEqual(vec3(1, 0, 0.2));
  });
});

describe('what alarms the eyes', () => {
  const fast = 12 * BL * DT;

  it('a pointer sweeping past is not alarming; one coming straight at the fish is', () => {
    const body = fishAtOrigin();
    // Sweeping sideways, 2 BL in front of the fish.
    const sweep = createPerception();
    sense(sweep, body, 2 * BL, -0.3, 0);
    const passing = sense(sweep, body, 2 * BL, -0.3 + fast, fast).stimulus;
    // Jabbing toward the fish from 3 BL to 1.8 BL in one tick.
    const jab = createPerception();
    sense(jab, body, 3 * BL, 0, 0);
    const coming = sense(jab, body, 3 * BL - 1.2 * BL, 0, 1.2 * BL).stimulus;
    expect(passing).toBeLessThan(M.startleThreshold / 2);
    expect(coming).toBeGreaterThan(M.startleThreshold);
  });

  it('fast motion close by is rough, whichever way it goes', () => {
    const body = fishAtOrigin();
    const p = createPerception();
    sense(p, body, 2 * BL, -0.3, 0);
    expect(sense(p, body, 2 * BL, -0.3 + fast, fast).roughness).toBeGreaterThan(0.5);
  });
});
