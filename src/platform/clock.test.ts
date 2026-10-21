import { describe, expect, it } from 'vitest';
import { createWallClock } from './clock';

describe('wall clock', () => {
  it('reads local time, shifted by the time zone', () => {
    let ms = Date.UTC(2026, 9, 21, 2, 0, 0);
    const clock = createWallClock(() => ms);
    const reading = clock.tick(0.1);
    const offset = -new Date(ms).getTimezoneOffset();
    expect(reading.utcOffsetMin).toBe(offset);
    expect(reading.clockSec).toBe(ms / 1000 + offset * 60);
    ms += 1000;
    expect(clock.tick(0.1).clockSec).toBe(ms / 1000 + offset * 60);
  });

  it('jumps by the debug offset and runs ahead while fast-forwarding', () => {
    const ms = Date.UTC(2026, 9, 21, 2, 0, 0);
    const clock = createWallClock(() => ms);
    const start = clock.tick(0.1).clockSec;
    clock.setOffsetHours(3);
    expect(clock.tick(0.1).clockSec).toBe(start + 3 * 3600);
    clock.setSpeed(60);
    for (let i = 0; i < 60; i++) clock.tick(0.1);
    expect(clock.read().clockSec).toBeCloseTo(start + 3 * 3600 + 6, 3);
    clock.setSpeed(1);
    expect(clock.tick(0.1).clockSec).toBe(start + 3 * 3600);
  });
});
