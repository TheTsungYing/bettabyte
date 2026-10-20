import type { WorldView } from '../sim/world';
import { type EventLog, formatEntry } from './event-log';
import { createStallDetector } from './probe';

/** Live renderer numbers; the renderer mutates this object in place every frame. */
export interface RenderStatsView {
  readonly drawCalls: number;
  readonly triangles: number;
  readonly geometries: number;
  readonly textures: number;
  readonly pixelRatio: number;
  readonly gpu: string;
}

export interface SeedInfo {
  value: number;
  source: 'url' | 'stored' | 'new';
  /** Whether a new seed reached persistent storage; null when not written. */
  persisted: boolean | null;
}

export interface OverlaySources {
  renderStats: RenderStatsView;
  seed: SeedInfo;
  /** The live world; mutated in place by the sim. */
  world: WorldView;
  /** Active pause reasons; empty while the loop runs. */
  pauseReasons(): Iterable<string>;
}

export interface DebugOverlay {
  setVisible(visible: boolean): void;
  /** Call once per rendered frame with the CPU time spent on sim + render. */
  recordFrame(workMs: number): void;
  dispose(): void;
}

export interface FrameWindow {
  frames: number;
  elapsedMs: number;
  workSumMs: number;
  workMaxMs: number;
}

export interface HeapInfo {
  usedBytes: number;
  totalBytes: number;
}

/** What the fish is doing, in debug-friendly units. */
export interface FishSnapshot {
  gait: string;
  speedBl: number;
  yawDeg: number;
  pitchDeg: number;
  tailHz: number;
  tailAmp: number;
  thrust: number;
  intent: string;
  intentSec: number;
  target: { x: number; y: number; z: number };
}

export interface PanelSnapshot {
  frame: FrameWindow;
  simTick: number;
  fish: FishSnapshot;
  pauseReasons: string;
  render: RenderStatsView;
  viewWidth: number;
  viewHeight: number;
  devicePixelRatio: number;
  /** Browser engine and version, e.g. `Edg/141.0.3537.71` inside WebView2. */
  browser: string;
  heap: HeapInfo | null;
  seed: SeedInfo;
  events: string[];
}

const REFRESH_MS = 500;
const MB = 1024 * 1024;

export function isDebugRequested(search: string): boolean {
  return new URLSearchParams(search).has('debug');
}

export function snapshotFish(world: WorldView): FishSnapshot {
  const { body, gait, pose, intent } = world.fish;
  const v = body.velocity;
  const toDeg = 180 / Math.PI;
  return {
    gait: gait.name,
    speedBl: Math.hypot(v.x, v.y, v.z) / world.tuning.bodyLength,
    yawDeg: body.yaw * toDeg,
    pitchDeg: body.pitch * toDeg,
    tailHz: gait.tailHz,
    tailAmp: pose.tailAmplitude,
    thrust: gait.thrust,
    intent: intent.kind,
    intentSec: intent.elapsed,
    target: { x: intent.target.x, y: intent.target.y, z: intent.target.z },
  };
}

function formatSeed(seed: SeedInfo): string {
  if (seed.source !== 'new') return `${seed.value} (${seed.source})`;
  return `${seed.value} (new, ${seed.persisted ? 'saved' : 'NOT saved'})`;
}

export function formatPanel(s: PanelSnapshot): string {
  const { frame: f, render: r } = s;
  const fps = f.elapsedMs > 0 ? (f.frames * 1000) / f.elapsedMs : 0;
  const interval = f.frames > 0 ? `${(f.elapsedMs / f.frames).toFixed(1)} ms` : '-';
  const workAvg = f.frames > 0 ? f.workSumMs / f.frames : 0;
  const heap = s.heap
    ? `${(s.heap.usedBytes / MB).toFixed(1)} / ${(s.heap.totalBytes / MB).toFixed(1)} MB`
    : 'n/a';
  const fish = s.fish;
  const target = [fish.target.x, fish.target.y, fish.target.z].map((n) => n.toFixed(2)).join(', ');
  const lines = [
    `fps    ${fps.toFixed(1)}  interval ${interval}`,
    `work   ${workAvg.toFixed(2)} ms avg  ${f.workMaxMs.toFixed(2)} max`,
    `tick   ${s.simTick}  loop ${s.pauseReasons === '' ? 'running' : `paused (${s.pauseReasons})`}`,
    `fish   ${fish.gait} ${fish.speedBl.toFixed(2)} BL/s  yaw ${fish.yawDeg.toFixed(0)}  pitch ${fish.pitchDeg.toFixed(0)}`,
    `tail   ${fish.tailHz.toFixed(1)} Hz  amp ${fish.tailAmp.toFixed(2)}  thrust ${fish.thrust.toFixed(2)}`,
    `intent ${fish.intent} ${fish.intentSec.toFixed(1)} s  target (${target})`,
    `draw   ${r.drawCalls} calls  ${r.triangles} tris  geo ${r.geometries}  tex ${r.textures}`,
    `view   ${s.viewWidth}x${s.viewHeight} dpr ${s.devicePixelRatio}  ratio ${r.pixelRatio.toFixed(2)}`,
    `gpu    ${r.gpu}`,
    `web    ${s.browser}`,
    `heap   ${heap}`,
    `seed   ${formatSeed(s.seed)}`,
    '-- events --',
    ...s.events,
  ];
  return lines.join('\n');
}

interface PerformanceWithMemory {
  memory?: { usedJSHeapSize: number; totalJSHeapSize: number };
}

function readHeap(): HeapInfo | null {
  // Chromium-only, non-standard; WebView2 exposes it.
  const memory = (performance as PerformanceWithMemory).memory;
  return memory ? { usedBytes: memory.usedJSHeapSize, totalBytes: memory.totalJSHeapSize } : null;
}

/** `Edg/x.y` (WebView2, Edge) or `Chrome/x.y`; WebView2 reports its runtime version here. */
export function browserVersion(userAgent: string): string {
  return (
    /\bEdg\/[\d.]+/.exec(userAgent)?.[0] ?? /\bChrome\/[\d.]+/.exec(userAgent)?.[0] ?? 'unknown'
  );
}

export function createDebugOverlay(
  sources: OverlaySources,
  log: EventLog,
  parent: HTMLElement = document.body,
): DebugOverlay {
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

  const browser = browserVersion(navigator.userAgent);
  const frame: FrameWindow = { frames: 0, elapsedMs: 0, workSumMs: 0, workMaxMs: 0 };
  // Independent of the app loop, so it reveals whether the platform itself stops rAF.
  const stall = createStallDetector();
  let windowStartMs = 0;
  let timer: ReturnType<typeof setInterval> | null = null;
  let probeHandle: number | null = null;

  function probe(nowMs: number): void {
    probeHandle = requestAnimationFrame(probe);
    if (stall.frame(nowMs)) {
      const seconds = (stall.lastGapMs / 1000).toFixed(1);
      const expected = Math.floor(stall.lastGapMs / REFRESH_MS);
      log.push(
        'raf-gap',
        `${seconds} s, timer ticks ${stall.lastGapTicks}/${expected}`,
        Date.now(),
      );
    }
  }

  function refresh(): void {
    stall.tick();
    const nowMs = performance.now();
    frame.elapsedMs = nowMs - windowStartMs;
    panel.textContent = formatPanel({
      frame,
      simTick: sources.world.tick,
      fish: snapshotFish(sources.world),
      pauseReasons: [...sources.pauseReasons()].join(', '),
      render: sources.renderStats,
      viewWidth: window.innerWidth,
      viewHeight: window.innerHeight,
      devicePixelRatio: window.devicePixelRatio,
      browser,
      heap: readHeap(),
      seed: sources.seed,
      events: log.entries().map(formatEntry),
    });
    windowStartMs = nowMs;
    frame.frames = 0;
    frame.workSumMs = 0;
    frame.workMaxMs = 0;
  }

  function start(): void {
    if (timer !== null) return;
    windowStartMs = performance.now();
    frame.frames = 0;
    frame.workSumMs = 0;
    frame.workMaxMs = 0;
    stall.reset();
    timer = setInterval(refresh, REFRESH_MS);
    probeHandle = requestAnimationFrame(probe);
  }

  function stop(): void {
    if (timer !== null) clearInterval(timer);
    if (probeHandle !== null) cancelAnimationFrame(probeHandle);
    timer = null;
    probeHandle = null;
  }

  return {
    setVisible(visible) {
      panel.hidden = !visible;
      if (visible) start();
      else stop();
    },
    recordFrame(workMs) {
      if (timer === null) return;
      frame.frames++;
      frame.workSumMs += workMs;
      if (workMs > frame.workMaxMs) frame.workMaxMs = workMs;
    },
    dispose() {
      stop();
      panel.remove();
    },
  };
}
