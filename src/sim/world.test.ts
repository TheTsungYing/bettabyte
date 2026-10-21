import { describe, expect, it } from 'vitest';
import { createRng } from './rng';
import { scriptedPointer } from './testing';
import { createWorld, type SimInput, stepWorld, type World } from './world';

const DT = 0.1;
const NO_POINTER: SimInput = { pointer: null, pointerTravel: 0 };

function run(world: World, steps: number, input: SimInput = NO_POINTER): World {
  for (let i = 0; i < steps; i++) stepWorld(world, DT, input);
  return world;
}

describe('world', () => {
  it('is deterministic for the same seed', () => {
    const a = run(createWorld(42), 500);
    const b = run(createWorld(42), 500);
    expect(a.fish).toEqual(b.fish);
    expect(a.tick).toBe(500);
    expect(a.dtSec).toBe(DT);
  });

  it('diverges for different seeds', () => {
    const a = run(createWorld(1), 200);
    const b = run(createWorld(2), 200);
    expect(a.fish.body.position).not.toEqual(b.fish.body.position);
  });

  it('keeps the fish clear of every wall over 10k steps, whatever the pointer does', () => {
    for (const seed of [7, 8, 9]) {
      const world = createWorld(seed);
      const { halfWidth, halfHeight, halfDepth } = world.bounds;
      const bl = world.tuning.bodyLength;
      const inputRng = createRng(99);
      const pointer = scriptedPointer(world.bounds);
      let minClearance = Number.POSITIVE_INFINITY;
      let travelled = 0;
      let sinceVertical = 0;
      for (let i = 0; i < 10_000; i++) {
        const phase = Math.floor(i / 1000) % 3;
        // Nothing; a pointer jumping wildly over the glass (startles); a slow, gentle one.
        const input: SimInput =
          phase === 0
            ? NO_POINTER
            : phase === 1
              ? pointer.moveTo((inputRng() * 2 - 1) * halfWidth, (inputRng() * 2 - 1) * halfHeight)
              : pointer.moveTo(Math.sin(i * 0.01) * halfWidth, Math.cos(i * 0.013) * halfHeight);
        stepWorld(world, DT, input);
        const { position: p } = world.fish.body;
        const { position: q } = world.fish.prevBody;
        // Going up for air (or a floating pellet) and lying on the sand are meant to reach the
        // surface and the floor (or the hammock, just under it), and the fish lingers there a while after; the
        // side and front glass must still be kept clear.
        const name = world.fish.behavior.name;
        sinceVertical = ['surface', 'eat', 'forage', 'sleep', 'rest', 'nest'].includes(name)
          ? 0
          : sinceVertical + DT;
        const vertical = sinceVertical < 15 ? Number.POSITIVE_INFINITY : halfHeight - Math.abs(p.y);
        // The hammock hangs on the right glass: lying on it (and settling onto it) is meant to
        // bring the fish close to that glass; the locomotion clamp still holds it at `skin`.
        const perch = world.decor.perches[world.fish.behavior.spot];
        const onHammock = (name === 'rest' || name === 'sleep') && perch?.kind === 'hammock';
        const sideways = onHammock ? Number.POSITIVE_INFINITY : halfWidth - Math.abs(p.x);
        minClearance = Math.min(minClearance, sideways, vertical, halfDepth - Math.abs(p.z));
        travelled += Math.hypot(p.x - q.x, p.y - q.y, p.z - q.z);
      }
      // The locomotion clamp sits at `skin`; steering alone must keep the fish off it.
      expect(minClearance / bl).toBeGreaterThan(world.tuning.skin + 0.05);
      expect(travelled).toBeGreaterThan(20);
    }
  });

  it('ignores non-positive or non-finite dt', () => {
    const world = createWorld(3);
    const before = JSON.parse(JSON.stringify(world.fish));
    stepWorld(world, 0, NO_POINTER);
    stepWorld(world, -1, NO_POINTER);
    stepWorld(world, Number.NaN, NO_POINTER);
    expect(world.tick).toBe(0);
    expect(world.fish).toEqual(before);
  });
});
