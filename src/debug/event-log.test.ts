import { describe, expect, it } from 'vitest';
import {
  createEventLog,
  describeValue,
  formatClock,
  formatEntry,
  POINT_MERGE_GAP_MS,
} from './event-log';

const kinds = (log: ReturnType<typeof createEventLog>) => log.entries().map((e) => e.kind);

describe('createEventLog', () => {
  it('keeps the newest entries once the ring is full', () => {
    const log = createEventLog(3);
    for (let i = 0; i < 5; i++) log.push(`e${i}`, '', i);
    expect(kinds(log)).toEqual(['e2', 'e3', 'e4']);
  });

  it('merges interleaved pointer bursts into one entry per kind', () => {
    const log = createEventLog();
    for (let i = 0; i < 10; i++) {
      log.pushPoint('pointermove', i, i * 2, 'mouse', i * 16);
      log.pushPoint('mousemove', i, i * 2, '', i * 16);
    }
    const entries = log.entries();
    expect(entries.map((e) => [e.kind, e.count, e.x, e.y])).toEqual([
      ['pointermove', 10, 9, 18],
      ['mousemove', 10, 9, 18],
    ]);
  });

  it('starts a new pointer entry after a one-off event or a quiet gap', () => {
    const log = createEventLog();
    log.pushPoint('pointermove', 0, 0, 'mouse', 0);
    log.push('visibility', 'hidden', 10);
    log.pushPoint('pointermove', 1, 1, 'mouse', 20);
    log.pushPoint('pointermove', 2, 2, 'mouse', 20 + POINT_MERGE_GAP_MS + 1);
    expect(log.entries().map((e) => [e.kind, e.count])).toEqual([
      ['pointermove', 1],
      ['visibility', 1],
      ['pointermove', 1],
      ['pointermove', 1],
    ]);
  });
});

describe('formatting', () => {
  it('formats local wall-clock time with milliseconds', () => {
    const ms = new Date(2026, 9, 20, 9, 5, 7, 42).getTime();
    expect(formatClock(ms)).toBe('09:05:07.042');
  });

  it('formats merged pointer entries with count and coordinates', () => {
    const log = createEventLog();
    const t = new Date(2026, 9, 20, 12, 0, 0, 0).getTime();
    log.pushPoint('pointermove', 10.4, 20.6, 'mouse', t);
    log.pushPoint('pointermove', 500, 300, 'mouse', t + 5);
    log.pushPoint('pointermove', 811.6, 400.2, 'mouse', t + 1500);
    const [entry] = log.entries();
    expect(entry && formatEntry(entry)).toBe('12:00:00.000 pointermove x3/1.5s mouse 812,400');
  });

  it('labels merged entries with their first time, so lines stay in order', () => {
    const log = createEventLog();
    log.pushPoint('pointermove', 0, 0, 'mouse', 1000);
    log.pushPoint('pointerdown', 0, 0, 'mouse btn0', 1100);
    log.pushPoint('pointermove', 1, 1, 'mouse', 1200);
    const firsts = log.entries().map((e) => e.firstMs);
    expect(firsts).toEqual([1000, 1100]);
  });

  it('describes raw values with their JS type', () => {
    expect(describeValue(0.75)).toBe('0.75 (number)');
    expect(describeValue('1')).toBe('"1" (string)');
    expect(describeValue('{"IsPaused":true}')).toBe('"{"IsPaused":true}" (string)');
    expect(describeValue(true)).toBe('true (boolean)');
    expect(describeValue(undefined)).toBe('undefined (undefined)');
    expect(describeValue('x'.repeat(100))).toHaveLength(60 + ' (string)'.length);
  });
});
