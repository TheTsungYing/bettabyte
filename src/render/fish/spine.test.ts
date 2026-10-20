import { describe, expect, it } from 'vitest';
import {
  computeSpine,
  createSpineBuffer,
  SPINE_JOINTS,
  SPINE_STRIDE,
  type SpineParams,
  yawAt,
} from './spine';

const PIVOT = 0.4;

function params(overrides: Partial<SpineParams> = {}): SpineParams {
  return {
    yawHistory: new Array(12).fill(0),
    alpha: 1,
    dtSec: 0.1,
    speed: 0.8,
    tailPhase: 0,
    tailAmplitude: 0,
    extraLagSec: 0,
    phaseLag: 0,
    pivot: PIVOT,
    ...overrides,
  };
}

function joint(spine: Float32Array, j: number) {
  const o = j * SPINE_STRIDE;
  return {
    x: spine[o] ?? Number.NaN,
    z: spine[o + 1] ?? Number.NaN,
    angle: spine[o + 2] ?? Number.NaN,
  };
}

function segmentLengths(spine: Float32Array): number[] {
  const lengths: number[] = [];
  for (let j = 0; j < SPINE_JOINTS; j++) {
    const a = joint(spine, j);
    const b = joint(spine, j + 1);
    lengths.push(Math.hypot(b.x - a.x, b.z - a.z));
  }
  return lengths;
}

/** Heading turned left at 3 rad/s for the whole history: newest first, so older is smaller. */
const turningLeft = Array.from({ length: 12 }, (_, i) => -0.3 * i);

describe('computeSpine', () => {
  it('lies straight along -x from the snout, with the pivot at the origin', () => {
    const spine = computeSpine(createSpineBuffer(), params());
    for (let j = 0; j <= SPINE_JOINTS; j++) {
      const { x, z, angle } = joint(spine, j);
      expect(x).toBeCloseTo(PIVOT - j / SPINE_JOINTS, 5);
      expect(z).toBeCloseTo(0, 5);
      expect(angle).toBeCloseTo(0, 5);
    }
  });

  it('keeps every segment the same length, however hard the body bends', () => {
    for (const overrides of [
      { yawHistory: turningLeft, speed: 0.1 },
      { yawHistory: turningLeft, tailAmplitude: 1, tailPhase: 1.3 },
    ]) {
      for (const length of segmentLengths(computeSpine(createSpineBuffer(), params(overrides)))) {
        expect(length).toBeCloseTo(1 / SPINE_JOINTS, 4);
      }
    }
  });

  it('bends the tail toward the inside of a turn, more toward the tail', () => {
    const spine = computeSpine(createSpineBuffer(), params({ yawHistory: turningLeft }));
    const tail = joint(spine, SPINE_JOINTS);
    // Turning left bends the body toward -z; the tail points where the head pointed earlier.
    expect(tail.z).toBeLessThan(-0.15);
    expect(tail.angle).toBeLessThan(joint(spine, SPINE_JOINTS / 2).angle);
    expect(joint(spine, 0).angle).toBeCloseTo(0, 5);
  });

  it('can bend much further than the old spine (more than 60 degrees at the tail)', () => {
    const spine = computeSpine(
      createSpineBuffer(),
      params({ yawHistory: turningLeft, speed: 0.2 }),
    );
    expect(Math.abs(joint(spine, SPINE_JOINTS).angle)).toBeGreaterThan(Math.PI / 3);
  });

  it('lets the fin spine trail the body spine', () => {
    const body = computeSpine(createSpineBuffer(), params({ yawHistory: turningLeft }));
    const fin = computeSpine(
      createSpineBuffer(),
      params({ yawHistory: turningLeft, extraLagSec: 0.12 }),
    );
    expect(joint(fin, SPINE_JOINTS).angle).toBeLessThan(joint(body, SPINE_JOINTS).angle);
  });
});

describe('yawAt', () => {
  it('passes through the recorded ticks and changes smoothly between them', () => {
    const history = [0.9, 0.5, 0.2, 0, -0.1, -0.1, -0.1, -0.1];
    for (let i = 0; i < 4; i++) expect(yawAt(history, i)).toBeCloseTo(history[i] ?? 0);
    // The turn rate (slope) is continuous across a tick, unlike linear interpolation.
    const slope = (x: number) => (yawAt(history, x) - yawAt(history, x + 1e-4)) / 1e-4;
    expect(slope(1 - 1e-3)).toBeCloseTo(slope(1 + 1e-3), 1);
  });
});
