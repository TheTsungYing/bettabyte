import { describe, expect, it } from 'vitest';
import {
  createGaitState,
  createSwimPose,
  type GaitRequest,
  type GaitState,
  type SwimPose,
  stepGait,
} from './gait';
import { createRng } from './rng';
import { DEFAULT_FISH_TUNING as T } from './tuning';

const DT = 0.1;

interface Harness {
  gait: GaitState;
  pose: SwimPose;
  step(request: GaitRequest, speed: number): void;
}

function setup(): Harness {
  const gait = createGaitState(T);
  const pose = createSwimPose();
  const rng = createRng(5);
  return {
    gait,
    pose,
    step: (request, speed) => stepGait(gait, pose, request, speed, T, rng, DT),
  };
}

describe('stepGait', () => {
  it('bursts for a few whole tail beats, then glides, ignoring further burst requests', () => {
    const { gait, step } = setup();
    step({ speed: 0, burst: true }, 0);
    expect(gait.name).toBe('burst');
    expect(gait.thrust).toBe(1);
    const beats = gait.burstSec * T.burstTailHz;
    expect(beats).toBeCloseTo(Math.round(beats));
    expect(beats).toBeGreaterThanOrEqual(T.burstBeatsMin);
    expect(beats).toBeLessThanOrEqual(T.burstBeatsMax);

    const sequence: string[] = [];
    for (let i = 0; i < 20; i++) {
      step({ speed: 0.8, burst: true }, 3);
      sequence.push(gait.name);
    }
    const firstGlide = sequence.indexOf('glide');
    expect(firstGlide).toBeGreaterThan(0);
    expect(sequence.slice(firstGlide)).not.toContain('burst');
    expect(gait.thrust).toBe(0);
  });

  it('ends a glide in a cruise once down to the requested speed', () => {
    const { gait, step } = setup();
    step({ speed: 0, burst: true }, 0);
    for (let i = 0; i < 10; i++) step({ speed: 0.8, burst: false }, 2);
    expect(gait.name).toBe('glide');
    step({ speed: 0.8, burst: false }, 0.7);
    expect(gait.name).toBe('cruise');
  });

  it('ends a glide in a hover when the fish wants to stop', () => {
    const { gait, step } = setup();
    step({ speed: 0, burst: true }, 0);
    for (let i = 0; i < 10; i++) step({ speed: 0, burst: false }, 1);
    expect(gait.name).toBe('glide');
    step({ speed: 0, burst: false }, T.hoverSpeed * 0.9);
    expect(gait.name).toBe('hover');
  });

  it('switches between hover and cruise with hysteresis', () => {
    const { gait, step } = setup();
    step({ speed: T.hoverSpeed * 1.25, burst: false }, 0);
    expect(gait.name).toBe('hover');
    step({ speed: T.hoverSpeed * 1.75, burst: false }, 0);
    expect(gait.name).toBe('cruise');
    step({ speed: T.hoverSpeed * 1.25, burst: false }, 0.3);
    expect(gait.name).toBe('cruise');
    step({ speed: 0, burst: false }, T.hoverSpeed);
    expect(gait.name).toBe('hover');
  });

  it('beats the tail harder and faster in a burst than in a hover', () => {
    const hover = setup();
    const burst = setup();
    for (let i = 0; i < 4; i++) {
      hover.step({ speed: 0, burst: false }, 0);
      burst.step({ speed: 0, burst: i === 0 }, 2);
    }
    expect(burst.gait.tailHz).toBeGreaterThan(hover.gait.tailHz * 3);
    expect(burst.pose.tailAmplitude).toBeGreaterThan(hover.pose.tailAmplitude * 3);
    expect(burst.pose.tailPhase).toBeGreaterThan(hover.pose.tailPhase);
    // Pectorals tuck in during a burst and flutter while hovering.
    expect(hover.pose.finFlutter).toBeGreaterThan(burst.pose.finFlutter);
  });

  it('holds cruise thrust below the cruise ceiling', () => {
    const { gait, step } = setup();
    for (let i = 0; i < 5; i++) {
      step({ speed: T.cruiseSpeedMax, burst: false }, 0);
      expect(gait.thrust).toBeLessThanOrEqual(T.cruiseThrustMax);
    }
    expect(gait.name).toBe('cruise');
    expect(gait.thrust).toBeGreaterThan(0);
  });
});
