import { describe, expect, it } from 'vitest';
import {
  addStartleFear,
  catchUpMind,
  createMind,
  eatPellet,
  isStuffed,
  type MindInput,
  stepMind,
} from './mind';
import { createPerception, type Perception } from './perception';
import { DEFAULT_TEMPERAMENT } from './temperament';
import { DEFAULT_MIND_TUNING as M } from './tuning';

const DT = 0.1;

function input(perception: Perception, overrides: Partial<MindInput> = {}): MindInput {
  return {
    perception,
    speed: 0,
    gait: 'hover',
    resting: false,
    attending: false,
    temperament: DEFAULT_TEMPERAMENT,
    tuning: M,
    asleep: false,
    circadianSleepiness: 0,
    roughFearScale: 1,
    ...overrides,
  };
}

function run(seconds: number, step: () => void): void {
  for (let i = 0; i < Math.round(seconds / DT); i++) step();
}

function seenPointer(): Perception {
  const p = createPerception();
  p.sense = 'seen';
  return p;
}

describe('fear', () => {
  it('jumps on a startle and has mostly faded ten seconds later', () => {
    const mind = createMind();
    const quiet = createPerception();
    addStartleFear(mind, DEFAULT_TEMPERAMENT, M);
    expect(mind.fear).toBeGreaterThan(0.7);
    run(10, () => stepMind(mind, input(quiet), DT));
    expect(mind.fear).toBeLessThan(0.25);
  });

  it('rises less in a bold fish', () => {
    const shy = createMind();
    const bold = createMind();
    addStartleFear(shy, { ...DEFAULT_TEMPERAMENT, boldness: 0 }, M);
    addStartleFear(bold, { ...DEFAULT_TEMPERAMENT, boldness: 1 }, M);
    expect(bold.fear).toBeLessThan(shy.fear);
  });
});

describe('novelty and curiosity', () => {
  it('watching uses the pointer up in about 25 s; doing other things restores it', () => {
    const mind = createMind();
    const seen = seenPointer();
    run(25, () => stepMind(mind, input(seen, { attending: true }), DT));
    expect(mind.novelty).toBeLessThan(0.05);
    expect(mind.curiosity).toBeLessThan(0.3);
    // Still in view, but the fish is busy with something else.
    run(60, () => stepMind(mind, input(seen), DT));
    expect(mind.novelty).toBeGreaterThan(0.3);
    run(60, () => stepMind(mind, input(seen), DT));
    expect(mind.novelty).toBeGreaterThan(0.55);
  });

  it('follows a fresh pointer up, then lingers after it is gone', () => {
    const mind = createMind();
    run(3, () => stepMind(mind, input(seenPointer()), DT));
    expect(mind.curiosity).toBeGreaterThan(0.8);
    const before = mind.curiosity;
    const gone = createPerception();
    run(M.curiosityHalfLife, () => stepMind(mind, input(gone), DT));
    expect(mind.curiosity).toBeCloseTo(before / 2, 1);
  });

  it('a pointer that returns after a long absence is news again', () => {
    const mind = createMind();
    mind.novelty = 0.1;
    const back = seenPointer();
    back.returned = true;
    stepMind(mind, input(back), DT);
    expect(mind.novelty).toBeGreaterThan(0.5);
  });
});

describe('energy', () => {
  it('drains while swimming, faster in a burst, and recovers fastest at rest', () => {
    const p = createPerception();
    const cruise = createMind();
    const burst = createMind();
    run(10, () => stepMind(cruise, input(p, { speed: 0.8, gait: 'cruise' }), DT));
    run(10, () => stepMind(burst, input(p, { speed: 3, gait: 'burst' }), DT));
    expect(cruise.energy).toBeLessThan(1);
    expect(burst.energy).toBeLessThan(cruise.energy);

    const hover = { ...cruise };
    const rest = { ...cruise };
    run(10, () => stepMind(hover, input(p), DT));
    run(10, () => stepMind(rest, input(p, { resting: true }), DT));
    expect(hover.energy).toBeGreaterThan(cruise.energy);
    expect(rest.energy).toBeGreaterThan(hover.energy);
  });
});

describe('fullness', () => {
  it('is stuffed after five to seven pellets, however hungry the fish was', () => {
    for (const appetite of [0.2, 0.5, 0.8]) {
      for (const hunger of [0, 1]) {
        const mind = createMind();
        mind.hunger = hunger;
        const t = { ...DEFAULT_TEMPERAMENT, appetite };
        let pellets = 0;
        while (!isStuffed(mind) && pellets < 20) {
          eatPellet(mind, M, t);
          pellets += 1;
        }
        expect(pellets).toBeGreaterThanOrEqual(5);
        expect(pellets).toBeLessThanOrEqual(7);
      }
    }
  });

  it('empties within the hour, awake or after a pause', () => {
    const mind = createMind();
    mind.fullness = 1;
    const quiet = createPerception();
    run(600, () => stepMind(mind, input(quiet), DT));
    expect(isStuffed(mind)).toBe(false);
    run(3000, () => stepMind(mind, input(quiet), DT));
    expect(mind.fullness).toBeLessThan(0.01);

    const paused = createMind();
    paused.fullness = 1;
    catchUpMind(paused, 1800, M, DEFAULT_TEMPERAMENT);
    expect(paused.fullness).toBeCloseTo(0.5, 5);
  });
});
