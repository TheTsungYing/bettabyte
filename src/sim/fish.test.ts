import { describe, expect, it } from 'vitest';
import type { BehaviorName } from './behaviors';
import { GAIT_NAMES, type GaitName } from './gait';
import { speedOf } from './locomotion';
import { createWorld, stepWorld } from './world';

const DT = 0.1;
const TEN_MINUTES = 6000;
const SEEDS = [1, 2, 3, 4];

interface Run {
  gaitTicks: Record<GaitName, number>;
  behaviors: Set<BehaviorName>;
  /** Gait entered right after each burst. */
  afterBurst: GaitName[];
  longestBurstSec: number;
  maxSpeedBl: number;
  maxYawRate: number;
  maxPitch: number;
}

function simulate(seed: number, ticks: number): Run {
  const world = createWorld(seed);
  const bl = world.tuning.bodyLength;
  const run: Run = {
    gaitTicks: { hover: 0, cruise: 0, burst: 0, glide: 0 },
    behaviors: new Set(),
    afterBurst: [],
    longestBurstSec: 0,
    maxSpeedBl: 0,
    maxYawRate: 0,
    maxPitch: 0,
  };
  let previous = world.fish.gait.name;
  let burstSec = 0;
  for (let i = 0; i < ticks; i++) {
    stepWorld(world, DT, { pointer: null, pointerTravel: 0 });
    const { gait, body, behavior } = world.fish;
    run.gaitTicks[gait.name]++;
    run.behaviors.add(behavior.name);
    if (gait.name === 'burst') burstSec += DT;
    if (previous === 'burst' && gait.name !== 'burst') {
      run.afterBurst.push(gait.name);
      run.longestBurstSec = Math.max(run.longestBurstSec, burstSec);
      burstSec = 0;
    }
    previous = gait.name;
    run.maxSpeedBl = Math.max(run.maxSpeedBl, speedOf(body) / bl);
    run.maxYawRate = Math.max(run.maxYawRate, Math.abs(body.yawRate));
    run.maxPitch = Math.max(run.maxPitch, Math.abs(body.pitch));
  }
  return run;
}

describe('fish over ten minutes', () => {
  const runs = SEEDS.map((seed) => simulate(seed, TEN_MINUTES));
  const tuning = createWorld(0).tuning;

  it('uses all four gaits and every behavior a fish left alone has', () => {
    const alone: BehaviorName[] = ['explore', 'hover', 'look', 'dash', 'rest'];
    for (const run of runs) {
      for (const gait of GAIT_NAMES) expect(run.gaitTicks[gait]).toBeGreaterThan(0);
      for (const name of alone) expect(run.behaviors.has(name)).toBe(true);
    }
  });

  it('spends most of its time hovering or cruising slowly', () => {
    for (const run of runs) {
      const calm = run.gaitTicks.hover + run.gaitTicks.cruise;
      expect(calm / TEN_MINUTES).toBeGreaterThan(0.8);
      expect(run.gaitTicks.hover / TEN_MINUTES).toBeGreaterThan(0.2);
    }
  });

  it('always glides after a burst, and a burst is only a few tail beats', () => {
    const maxBurstSec = tuning.burstBeatsMax / tuning.burstTailHz + DT + 1e-9;
    for (const run of runs) {
      expect(run.afterBurst.length).toBeGreaterThan(0);
      expect(new Set(run.afterBurst)).toEqual(new Set(['glide']));
      expect(run.longestBurstSec).toBeLessThanOrEqual(maxBurstSec);
    }
  });

  it('stays within the speed, turn-rate and pitch limits', () => {
    const maxTurnRate = Math.max(
      tuning.turnRateHover,
      tuning.turnRateCruise,
      tuning.turnRateBurst,
      tuning.turnRateGlide,
    );
    for (const run of runs) {
      expect(run.maxSpeedBl).toBeLessThanOrEqual(tuning.maxSpeed);
      expect(run.maxSpeedBl).toBeGreaterThan(2.5);
      expect(run.maxYawRate).toBeLessThanOrEqual(maxTurnRate + 1e-9);
      expect(run.maxPitch).toBeLessThanOrEqual(tuning.maxPitch + 1e-9);
    }
  });
});

describe('yaw history', () => {
  it('keeps the unwrapped heading of recent ticks, newest first', () => {
    const world = createWorld(5);
    for (let i = 0; i < 300; i++) {
      stepWorld(world, DT, { pointer: null, pointerTravel: 0 });
      const { yawHistory, body } = world.fish;
      expect(Math.cos(yawHistory[0] ?? Number.NaN)).toBeCloseTo(Math.cos(body.yaw));
      expect(Math.sin(yawHistory[0] ?? Number.NaN)).toBeCloseTo(Math.sin(body.yaw));
      // Consecutive entries differ by at most one tick of turning.
      expect(Math.abs((yawHistory[0] ?? 0) - (yawHistory[1] ?? 0))).toBeLessThanOrEqual(
        world.tuning.turnRateBurst * DT + 1e-9,
      );
    }
  });
});
