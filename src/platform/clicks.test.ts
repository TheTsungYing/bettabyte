import { describe, expect, it } from 'vitest';
import { createClickFilter } from './clicks';
import type { PointerPosition } from './input';

const at = (x: number, y: number): PointerPosition => ({ x, y });

function press(
  filter: ReturnType<typeof createClickFilter>,
  x: number,
  y: number,
  ms: number,
  holdMs = 80,
  moveTo = { x, y },
) {
  filter.down(x, y, ms);
  filter.up(moveTo.x, moveTo.y, ms + holdMs, at(moveTo.x / 100, moveTo.y / 100));
}

describe('click filter', () => {
  it('lets a single click through once the double-click window has passed', () => {
    const filter = createClickFilter();
    const out: PointerPosition[] = [];
    press(filter, 50, 20, 0);
    expect(filter.take(300, out)).toBe(0);
    expect(filter.take(500, out)).toBe(1);
    expect(out[0]).toEqual(at(0.5, 0.2));
    expect(filter.lastVerdict).toBe('single');
    expect(filter.take(900, out)).toBe(0);
  });

  it('drops both halves of a double click (opening a desktop icon)', () => {
    const filter = createClickFilter();
    const out: PointerPosition[] = [];
    press(filter, 50, 20, 0);
    press(filter, 52, 21, 200);
    expect(filter.lastVerdict).toBe('double');
    expect(filter.take(2000, out)).toBe(0);
  });

  it('keeps two quick clicks far apart as two clicks', () => {
    const filter = createClickFilter();
    const out: PointerPosition[] = [];
    press(filter, 10, 10, 0);
    press(filter, 300, 10, 200);
    expect(filter.take(2000, out)).toBe(2);
  });

  it('ignores drags (selecting icons) and long presses', () => {
    const filter = createClickFilter();
    const out: PointerPosition[] = [];
    press(filter, 50, 50, 0, 80, { x: 120, y: 90 });
    expect(filter.lastVerdict).toBe('drag');
    press(filter, 50, 50, 1000, 1500);
    expect(filter.lastVerdict).toBe('drag');
    expect(filter.take(5000, out)).toBe(0);
  });

  it('ignores a release without a press, and a press that never got its release', () => {
    const filter = createClickFilter();
    const out: PointerPosition[] = [];
    filter.up(10, 10, 0, at(0, 0));
    expect(filter.lastVerdict).toBe('unmatched');
    filter.down(10, 10, 100);
    press(filter, 200, 10, 3000);
    expect(filter.take(5000, out)).toBe(1);
    expect(out[0]).toEqual(at(2, 0.1));
  });
});
