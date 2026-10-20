export interface DebugOverlay {
  setVisible(visible: boolean): void;
  recordFrame(timeMs: number, workMs: number, simTicks: number): void;
  dispose(): void;
}

const REFRESH_MS = 500;

export function isDebugRequested(search: string): boolean {
  return new URLSearchParams(search).has('debug');
}

export function createDebugOverlay(parent: HTMLElement = document.body): DebugOverlay {
  const panel = document.createElement('div');
  panel.style.cssText = [
    'position:fixed',
    'top:8px',
    'left:8px',
    'z-index:10',
    'padding:6px 8px',
    'font:12px/1.4 ui-monospace,Consolas,monospace',
    'color:#cfe8ff',
    'background:rgba(0,0,0,0.55)',
    'border-radius:4px',
    'white-space:pre',
    'pointer-events:none',
  ].join(';');
  panel.hidden = true;
  parent.append(panel);

  let visible = false;
  let windowStartMs: number | null = null;
  let framesInWindow = 0;
  let workEmaMs = 0;

  return {
    setVisible(next) {
      visible = next;
      panel.hidden = !next;
      windowStartMs = null;
    },
    recordFrame(timeMs, workMs, simTicks) {
      if (!visible) return;
      workEmaMs = workEmaMs === 0 ? workMs : workEmaMs + (workMs - workEmaMs) * 0.1;
      if (windowStartMs === null) {
        windowStartMs = timeMs;
        framesInWindow = 0;
        return;
      }
      framesInWindow++;
      const elapsedMs = timeMs - windowStartMs;
      if (elapsedMs < REFRESH_MS) return;
      const fps = (framesInWindow * 1000) / elapsedMs;
      panel.textContent = `fps   ${fps.toFixed(1)}\nframe ${workEmaMs.toFixed(2)} ms\ntick  ${simTicks}`;
      windowStartMs = timeMs;
      framesInWindow = 0;
    },
    dispose() {
      panel.remove();
    },
  };
}
