import { describe, expect, it, vi } from 'vitest';
import { RELOAD_DELAY_MS, reloadOnContextLoss } from './context-loss';

describe('reloadOnContextLoss', () => {
  it('reloads after a delay, once, however many losses follow', () => {
    const canvas = new EventTarget();
    const reload = vi.fn();
    const pending: { run: () => void; ms: number }[] = [];
    reloadOnContextLoss(canvas, reload, (run, ms) => pending.push({ run, ms }));

    canvas.dispatchEvent(new Event('webglcontextlost'));
    canvas.dispatchEvent(new Event('webglcontextlost'));

    expect(pending).toHaveLength(1);
    expect(pending[0]?.ms).toBe(RELOAD_DELAY_MS);
    expect(reload).not.toHaveBeenCalled();
    pending[0]?.run();
    expect(reload).toHaveBeenCalledTimes(1);
  });
});
