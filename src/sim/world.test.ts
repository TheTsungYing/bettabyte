import { describe, expect, it } from 'vitest';
import { createRng } from './rng';
import { createWorld, type SimInput, stepWorld, type World } from './world';

const DT = 0.1;
const NO_POINTER: SimInput = { pointer: null };

function run(world: World, steps: number, input: SimInput = NO_POINTER): World {
  for (let i = 0; i < steps; i++) stepWorld(world, DT, input);
  return world;
}

describe('world', () => {
  it('is deterministic for the same seed', () => {
    const a = run(createWorld(42), 500);
    const b = run(createWorld(42), 500);
    expect(a.fish.position).toEqual(b.fish.position);
    expect(a.tick).toBe(500);
  });

  it('diverges for different seeds', () => {
    const a = run(createWorld(1), 200);
    const b = run(createWorld(2), 200);
    expect(a.fish.position).not.toEqual(b.fish.position);
  });

  it('keeps the fish inside the tank over 10k steps, including extreme pointer input', () => {
    const world = createWorld(7);
    const { halfWidth, halfHeight, halfDepth } = world.bounds;
    const inputRng = createRng(99);
    let travelled = 0;
    for (let i = 0; i < 10_000; i++) {
      const phase = Math.floor(i / 1000) % 3;
      const input: SimInput =
        phase === 0
          ? NO_POINTER
          : phase === 1
            ? { pointer: { x: inputRng() * 2 - 1, y: inputRng() * 2 - 1 } }
            : { pointer: { x: 50, y: -50 } };
      stepWorld(world, DT, input);
      const { position: p, prevPosition: q } = world.fish;
      expect(Math.abs(p.x)).toBeLessThanOrEqual(halfWidth);
      expect(Math.abs(p.y)).toBeLessThanOrEqual(halfHeight);
      expect(Math.abs(p.z)).toBeLessThanOrEqual(halfDepth);
      travelled += Math.hypot(p.x - q.x, p.y - q.y, p.z - q.z);
    }
    expect(travelled).toBeGreaterThan(1);
  });

  it('ignores non-positive or non-finite dt', () => {
    const world = createWorld(3);
    const before = { ...world.fish.position };
    stepWorld(world, 0, NO_POINTER);
    stepWorld(world, -1, NO_POINTER);
    stepWorld(world, Number.NaN, NO_POINTER);
    expect(world.tick).toBe(0);
    expect(world.fish.position).toEqual(before);
  });
});
