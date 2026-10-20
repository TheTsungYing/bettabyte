import { describe, expect, it } from 'vitest';
import { normalizePointer, trackPointer } from './input';

describe('normalizePointer', () => {
  it('maps corners and centre to [-1, 1] with +y up', () => {
    expect(normalizePointer(0, 0, 200, 100)).toEqual({ x: -1, y: 1 });
    expect(normalizePointer(200, 100, 200, 100)).toEqual({ x: 1, y: -1 });
    expect(normalizePointer(100, 50, 200, 100)).toEqual({ x: 0, y: 0 });
  });

  it('clamps positions outside the viewport', () => {
    expect(normalizePointer(-50, 500, 200, 100)).toEqual({ x: -1, y: -1 });
  });

  it('handles a zero-sized viewport', () => {
    expect(normalizePointer(10, 10, 0, 0)).toEqual({ x: 0, y: 0 });
  });
});

type Listener = (event: { clientX: number; clientY: number }) => void;

function fakeWindow() {
  const listeners: Record<string, Listener> = {};
  const target = (name: string, fn: Listener) => {
    listeners[name] = fn;
  };
  const win = {
    innerWidth: 200,
    innerHeight: 100,
    addEventListener: target,
    removeEventListener: () => {},
    document: {
      documentElement: {
        addEventListener: (name: string, fn: Listener) => target(`root:${name}`, fn),
        removeEventListener: () => {},
      },
    },
  };
  const fire = (name: string, clientX = 0, clientY = 0) => listeners[name]?.({ clientX, clientY });
  return { win: win as unknown as Window, fire };
}

describe('trackPointer', () => {
  it('sums the path travelled between reads, so a shake that ends where it began still counts', () => {
    const { win, fire } = fakeWindow();
    const pointer = trackPointer(win);
    expect(pointer.position).toBeNull();
    fire('pointermove', 100, 50);
    expect(pointer.takeTravel(0, 0.1)).toBe(0);
    fire('pointermove', 130, 50);
    fire('pointermove', 100, 50);
    fire('pointermove', 100, 90);
    expect(pointer.takeTravel(100, 0.1)).toBe(100);
    expect(pointer.takeTravel(200, 0.1)).toBe(0);
    expect(pointer.position).toEqual({ x: 0, y: -0.8 });
  });

  it('spreads travel over a stall instead of reporting it as one flick', () => {
    const { win, fire } = fakeWindow();
    const pointer = trackPointer(win);
    fire('pointermove', 0, 0);
    pointer.takeTravel(0, 0.1);
    fire('pointermove', 100, 0);
    // A whole second since the last step: 100 px/s, so 10 px for a 0.1 s step.
    expect(pointer.takeTravel(1000, 0.1)).toBeCloseTo(10);
  });

  it('forgets the position when the pointer leaves the page', () => {
    const { win, fire } = fakeWindow();
    const pointer = trackPointer(win);
    fire('pointermove', 10, 10);
    fire('root:pointerleave');
    expect(pointer.position).toBeNull();
  });
});
