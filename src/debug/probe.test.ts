import { describe, expect, it } from 'vitest';
import { createStallDetector } from './probe';

describe('createStallDetector', () => {
  it('ignores regular frames and the very first frame', () => {
    const stall = createStallDetector(1000);
    expect(stall.frame(5000)).toBe(false);
    for (let t = 5016; t < 6000; t += 16) expect(stall.frame(t)).toBe(false);
  });

  it('reports the gap and the timer ticks counted during it', () => {
    const stall = createStallDetector(1000);
    stall.frame(0);
    for (let i = 0; i < 6; i++) stall.tick();
    expect(stall.frame(3000)).toBe(true);
    expect(stall.lastGapMs).toBe(3000);
    expect(stall.lastGapTicks).toBe(6);
  });

  it('starts fresh after reset', () => {
    const stall = createStallDetector(1000);
    stall.frame(0);
    stall.reset();
    expect(stall.frame(10_000)).toBe(false);
  });
});
