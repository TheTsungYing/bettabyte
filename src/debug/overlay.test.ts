import { describe, expect, it } from 'vitest';
import { createWorld, stepWorld } from '../sim/world';
import {
  browserVersion,
  formatMemoryStatus,
  formatMind,
  formatPanel,
  type MindSnapshot,
  type PanelSnapshot,
  snapshotFish,
  snapshotMind,
} from './overlay';

const quietMind = (overrides: Partial<MindSnapshot> = {}): MindSnapshot => ({
  scores: [
    { name: 'explore', score: 0.4, chance: 0.52 },
    { name: 'hover', score: 0.32, chance: 0.27 },
  ],
  energy: 0.8,
  fear: 0,
  curiosity: 0.1,
  novelty: 1,
  sense: 'no pointer',
  distanceBl: null,
  angleDeg: null,
  stillSec: 1e9,
  pointerSpeedBl: 0,
  lastKnown: null,
  confidence: 0,
  decisions: [],
  ...overrides,
});

const snapshot = (overrides: Partial<PanelSnapshot> = {}): PanelSnapshot => ({
  frame: { frames: 15, elapsedMs: 500, workSumMs: 6, workMaxMs: 1.25 },
  simTick: 42,
  fish: {
    gait: 'cruise',
    speedBl: 0.724,
    yawDeg: 123.4,
    pitchDeg: -4.2,
    tailHz: 2.06,
    tailAmp: 0.451,
    thrust: 0.08,
    behavior: 'explore',
    behaviorSec: 3.21,
    target: { x: 0.42, y: -0.1, z: 0.051 },
  },
  mind: quietMind(),
  habits: {
    time: '21:34',
    mode: 'timer 8-22',
    light: 1,
    warmth: 0,
    hunger: 0.5,
    air: 0.3,
    sleepiness: 0.2,
    activity: 0.9,
    pellets: 3,
    bed: 'plant',
    lastClick: 'feed (single)',
  },
  learning: {
    trust: 0.42,
    gainedToday: 0.08,
    dailyCap: 0.16,
    nature: { boldness: 0.61, curiosity: 0.45, activity: 0.52, appetite: 0.7 },
    habituation: { tap: 0.83, flick: 1, splash: 0.95 },
    routine: '         .:#            ',
    nextMeal: '21:00',
    waiting: 0,
    nest: 0.4,
    bubbles: 56,
    memory: 'fresh start (no save found)  not saved yet',
  },
  pauseReasons: '',
  render: {
    drawCalls: 2,
    triangles: 12,
    geometries: 2,
    textures: 0,
    pixelRatio: 1,
    gpu: 'Test GPU',
    gpuMs: 1.234,
    gpuTimer: true,
  },
  viewWidth: 1920,
  viewHeight: 1080,
  devicePixelRatio: 1.25,
  browser: 'Edg/141.0.0.0',
  heap: { usedBytes: 12.5 * 1024 * 1024, totalBytes: 20 * 1024 * 1024 },
  seed: { value: 7, source: 'origin' },
  events: ['12:00:00.000 click'],
  ...overrides,
});

describe('formatPanel', () => {
  it('shows frame, render, environment, memory and seed numbers', () => {
    const lines = formatPanel(snapshot()).split('\n');
    expect(lines).toEqual([
      'fps    30.0  interval 33.3 ms',
      'work   0.40 ms avg  1.25 max',
      'tick   42  loop running',
      'fish   cruise 0.72 BL/s  yaw 123  pitch -4',
      'tail   2.1 Hz  amp 0.45  thrust 0.08',
      'behav  explore 3.2 s  target (0.42, -0.10, 0.05)',
      'score >explore ####...... 0.40  52%',
      'score  hover   ###....... 0.32  27%',
      'mind   energy 0.80  fear 0.00  curious 0.10  novelty 1.00',
      'sense  no pointer',
      'memory none',
      '-- decisions --',
      'day    21:34  timer 8-22  light 1.00  warm 0.00',
      'needs  hunger 0.50  air 0.30  sleepy 0.20  active 0.90',
      'water  pellets 3  bed plant  click feed (single)',
      'trust  0.42  today +0.080 / 0.160',
      'nature bold 0.61  curious 0.45  active 0.52  appetite 0.70',
      'habit  tap 0.83  flick 1.00  splash 0.95',
      'meals  [         .:#            ]  next 21:00  waiting 0.00',
      'nest   0.40 (56 bubbles)',
      'store  fresh start (no save found)  not saved yet',
      'draw   2 calls  12 tris  geo 2  tex 0',
      'gpu ms 1.23 per frame',
      'view   1920x1080 dpr 1.25  ratio 1.00',
      'gpu    Test GPU',
      'web    Edg/141.0.0.0',
      'heap   12.5 / 20.0 MB',
      'seed   7 (origin)',
      '-- events --',
      '12:00:00.000 click',
    ]);
  });

  it('handles a paused loop, missing heap info and an unsaved seed', () => {
    const text = formatPanel(
      snapshot({
        frame: { frames: 0, elapsedMs: 500, workSumMs: 0, workMaxMs: 0 },
        pauseReasons: 'lively',
        heap: null,
        seed: { value: 9, source: 'url' },
      }),
    );
    expect(text).toContain('fps    0.0  interval -');
    expect(
      formatPanel(
        snapshot({
          render: { ...snapshot().render, gpuMs: Number.NaN, gpuTimer: false },
        }),
      ),
    ).toContain('gpu ms not supported');
    expect(text).toContain('loop paused (lively)');
    expect(text).toContain('heap   n/a');
    expect(text).toContain('seed   9 (url)');
  });
});

describe('snapshotFish', () => {
  it('reports speed in body lengths and angles in degrees', () => {
    const world = createWorld(11);
    for (let i = 0; i < 50; i++) stepWorld(world, 0.1, { pointer: null, pointerTravel: 0 });
    const fish = snapshotFish(world);
    const { body, behavior } = world.fish;
    const v = body.velocity;
    expect(fish.speedBl).toBeCloseTo(Math.hypot(v.x, v.y, v.z) / world.tuning.bodyLength);
    expect(fish.yawDeg).toBeCloseTo((body.yaw * 180) / Math.PI);
    expect(fish.behavior).toBe(behavior.name);
    expect(fish.target).toEqual(behavior.target);
    expect(fish.target).not.toBe(behavior.target);
  });
});

describe('formatMind', () => {
  it('shows what the fish senses, remembers and recently decided', () => {
    const lines = formatMind(
      quietMind({
        sense: 'seen',
        distanceBl: 2.34,
        angleDeg: 35.2,
        pointerSpeedBl: 1.25,
        stillSec: 0.4,
        lastKnown: { x: 0.5, y: 0.1, z: 0.6 },
        confidence: 0.83,
        decisions: [{ ago: 3.21, from: 'explore', to: 'watch', reason: 'sensed', score: 0.71 }],
      }),
      'hover',
    );
    expect(lines).toContain('score >hover   ###....... 0.32  27%');
    expect(lines).toContain('sense  seen  2.3 BL  35 deg  1.3 BL/s  still 0.4 s');
    expect(lines).toContain('memory (0.50, 0.10, 0.60)  conf 0.83');
    expect(lines.at(-1)).toBe('  -3.2 s  explore > watch  sensed 0.71');
  });
});

describe('snapshotMind', () => {
  it('lists every scored behavior with chances that sum to one', () => {
    const world = createWorld(4);
    for (let i = 0; i < 50; i++) stepWorld(world, 0.1, { pointer: null, pointerTravel: 0 });
    const mind = snapshotMind(world);
    expect(mind.scores.map((row) => row.name)).toContain('watch');
    expect(mind.scores.reduce((sum, row) => sum + row.chance, 0)).toBeCloseTo(1);
    expect(mind.sense).toBe('no pointer');
  });
});

describe('browserVersion', () => {
  it('prefers the Edge token that WebView2 reports', () => {
    const webView2 =
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36 Edg/141.0.3537.71';
    expect(browserVersion(webView2)).toBe('Edg/141.0.3537.71');
    expect(browserVersion('Mozilla/5.0 Chrome/140.0.1.2 Safari/537.36')).toBe('Chrome/140.0.1.2');
    expect(browserVersion('curl/8')).toBe('unknown');
  });
});

describe('formatMemoryStatus', () => {
  it('tells the owner an unreadable save was kept aside', () => {
    const status = { savedClock: null, failing: false } as const;
    expect(
      formatMemoryStatus({ ...status, source: { kind: 'unreadable', backedUp: true } }),
    ).toContain('存檔讀不回來，已備份');
    expect(
      formatMemoryStatus({ ...status, source: { kind: 'unreadable', backedUp: false } }),
    ).toContain('存檔讀不回來，備份失敗');
  });
});
