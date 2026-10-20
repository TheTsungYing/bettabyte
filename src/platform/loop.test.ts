import { describe, expect, it } from 'vitest';
import { createLoop, type FrameScheduler, type LoopOptions } from './loop';

class FakeScheduler implements FrameScheduler {
  time = 0;
  private pending: ((timeMs: number) => void) | null = null;
  private nextHandle = 1;

  request(callback: (timeMs: number) => void): number {
    this.pending = callback;
    return this.nextHandle++;
  }

  cancel(): void {
    this.pending = null;
  }

  now(): number {
    return this.time;
  }

  get hasPending(): boolean {
    return this.pending !== null;
  }

  /** Simulates display refreshes at `hz` for `seconds`, with optional timestamp jitter. */
  runDisplay(hz: number, seconds: number, jitterMs = 0): void {
    const frames = Math.round(hz * seconds);
    const base = this.time;
    for (let i = 1; i <= frames; i++) {
      const jitter = jitterMs * (i % 2 === 0 ? 1 : -1);
      this.time = base + (i * 1000) / hz + jitter;
      const callback = this.pending;
      this.pending = null;
      callback?.(this.time);
    }
  }
}

function setup(overrides: Partial<LoopOptions> = {}) {
  const scheduler = new FakeScheduler();
  const counts = { steps: 0, renders: 0, alphas: [] as number[] };
  const loop = createLoop({
    simHz: 10,
    fpsCap: 30,
    scheduler,
    step: () => {
      counts.steps++;
    },
    render: (alpha) => {
      counts.renders++;
      counts.alphas.push(alpha);
    },
    ...overrides,
  });
  return { scheduler, counts, loop };
}

describe('createLoop', () => {
  it('steps the sim at a fixed 10 Hz and caps renders at 30 fps on a 60 Hz display', () => {
    const { scheduler, counts, loop } = setup();
    loop.start();
    scheduler.runDisplay(60, 2, 0.4);
    expect(counts.steps).toBeGreaterThanOrEqual(19);
    expect(counts.steps).toBeLessThanOrEqual(20);
    expect(counts.renders).toBeGreaterThanOrEqual(59);
    expect(counts.renders).toBeLessThanOrEqual(61);
    for (const alpha of counts.alphas) {
      expect(alpha).toBeGreaterThanOrEqual(0);
      expect(alpha).toBeLessThan(1);
    }
  });

  it('approximates a 60 fps cap on a 144 Hz display', () => {
    const { scheduler, counts, loop } = setup({ fpsCap: 60 });
    loop.start();
    scheduler.runDisplay(144, 2);
    expect(counts.renders).toBeGreaterThanOrEqual(110);
    expect(counts.renders).toBeLessThanOrEqual(122);
  });

  it('stops scheduling while paused and resumes without a catch-up burst', () => {
    const { scheduler, counts, loop } = setup();
    loop.start();
    scheduler.runDisplay(60, 1);
    loop.setPaused('hidden', true);
    expect(loop.paused).toBe(true);
    expect(scheduler.hasPending).toBe(false);

    scheduler.time += 60_000;
    const stepsBefore = counts.steps;
    loop.setPaused('hidden', false);
    scheduler.runDisplay(60, 0.5);
    expect(counts.steps - stepsBefore).toBeLessThanOrEqual(5);
  });

  it('stays paused until every pause reason is cleared', () => {
    const { scheduler, loop } = setup();
    loop.start();
    loop.setPaused('hidden', true);
    loop.setPaused('lively', true);
    loop.setPaused('hidden', false);
    expect(loop.paused).toBe(true);
    expect(scheduler.hasPending).toBe(false);
    loop.setPaused('lively', false);
    expect(scheduler.hasPending).toBe(true);
  });

  it('reports pause reason changes once per actual change', () => {
    const changes: string[][] = [];
    const { loop } = setup({ onPauseChanged: (reasons) => changes.push([...reasons]) });
    loop.start();
    loop.setPaused('lively', true);
    loop.setPaused('lively', true);
    loop.setPaused('hidden', true);
    loop.setPaused('lively', false);
    loop.setPaused('lively', false);
    expect(changes).toEqual([['lively'], ['lively', 'hidden'], ['hidden']]);
    expect([...loop.pauseReasons]).toEqual(['hidden']);
  });
});
