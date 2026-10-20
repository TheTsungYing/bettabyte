import { describe, expect, it } from 'vitest';
import { browserVersion, formatPanel, type PanelSnapshot } from './overlay';

const snapshot = (overrides: Partial<PanelSnapshot> = {}): PanelSnapshot => ({
  frame: { frames: 15, elapsedMs: 500, workSumMs: 6, workMaxMs: 1.25 },
  simTick: 42,
  pauseReasons: '',
  render: {
    drawCalls: 2,
    triangles: 12,
    geometries: 2,
    textures: 0,
    pixelRatio: 1,
    gpu: 'Test GPU',
  },
  viewWidth: 1920,
  viewHeight: 1080,
  devicePixelRatio: 1.25,
  browser: 'Edg/141.0.0.0',
  heap: { usedBytes: 12.5 * 1024 * 1024, totalBytes: 20 * 1024 * 1024 },
  seed: { value: 7, source: 'stored', persisted: null },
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
      'draw   2 calls  12 tris  geo 2  tex 0',
      'view   1920x1080 dpr 1.25  ratio 1.00',
      'gpu    Test GPU',
      'web    Edg/141.0.0.0',
      'heap   12.5 / 20.0 MB',
      'seed   7 (stored)',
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
        seed: { value: 9, source: 'new', persisted: false },
      }),
    );
    expect(text).toContain('fps    0.0  interval -');
    expect(text).toContain('loop paused (lively)');
    expect(text).toContain('heap   n/a');
    expect(text).toContain('seed   9 (new, NOT saved)');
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
