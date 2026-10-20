import { describe, expect, it } from 'vitest';
import { normalizePointer } from './input';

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
