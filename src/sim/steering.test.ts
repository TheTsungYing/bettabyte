import { describe, expect, it } from 'vitest';
import type { TankBounds } from './locomotion';
import { arriveSpeed, avoidWalls, headingOf, wallMarginFor } from './steering';
import { DEFAULT_FISH_TUNING as T } from './tuning';
import { vec3 } from './vec3';

const BOUNDS: TankBounds = { halfWidth: 1.6, halfHeight: 0.9, halfDepth: 0.6 };
const FORWARD_X = vec3(1, 0, 0);

describe('avoidWalls', () => {
  it('leaves the middle of the tank alone', () => {
    const out = vec3();
    expect(avoidWalls(vec3(), FORWARD_X, 0.3, BOUNDS, T, out)).toBe(0);
    expect(out).toEqual(vec3());
  });

  it('pushes inward near every wall, harder the closer the fish gets', () => {
    const out = vec3();
    let last = 0;
    for (const x of [1.25, 1.3, 1.35]) {
      const urgency = avoidWalls(vec3(x, 0, 0), FORWARD_X, 0, BOUNDS, T, out);
      expect(out.x).toBeLessThan(0);
      expect(urgency).toBeGreaterThan(last);
      last = urgency;
    }
    avoidWalls(vec3(0, -0.85, 0), FORWARD_X, 0.3, BOUNDS, T, out);
    expect(out.y).toBeGreaterThan(0);
    avoidWalls(vec3(0, 0, 0.55), FORWARD_X, 0.3, BOUNDS, T, out);
    expect(out.z).toBeLessThan(0);
  });

  it('reacts earlier when heading into the wall than when heading away', () => {
    const towards = vec3();
    const away = vec3();
    avoidWalls(vec3(1, 0, 0), vec3(1, 0, 0), 0.3, BOUNDS, T, towards);
    avoidWalls(vec3(1, 0, 0), vec3(-1, 0, 0), 0.3, BOUNDS, T, away);
    expect(towards.x).toBeLessThan(away.x);
  });

  it('keeps the middle of every axis free, with a thinner zone at floor and surface', () => {
    expect(wallMarginFor(BOUNDS, 'z', T)).toBeLessThanOrEqual(BOUNDS.halfDepth * 0.5);
    expect(wallMarginFor(BOUNDS, 'y', T)).toBeLessThan(wallMarginFor(BOUNDS, 'x', T));
  });
});

describe('arriveSpeed', () => {
  it('eases from cruise speed to zero across the slow radius', () => {
    expect(arriveSpeed(10, 0.8, T)).toBe(0.8);
    expect(arriveSpeed(T.slowRadius / 2, 0.8, T)).toBeCloseTo(0.4);
    expect(arriveSpeed(0, 0.8, T)).toBe(0);
  });
});

describe('headingOf', () => {
  it('matches the forwardOf convention and keeps the yaw for vertical directions', () => {
    const out = { yaw: 0, pitch: 0 };
    headingOf(vec3(0, 0, -1), 0, out);
    expect(out.yaw).toBeCloseTo(Math.PI / 2);
    headingOf(vec3(0, 1, 0), 1.2, out);
    expect(out.yaw).toBe(1.2);
    expect(out.pitch).toBeCloseTo(Math.PI / 2);
  });
});
