import { SCORED_BEHAVIORS } from '../sim/behaviors';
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
  /** How the latest click was judged (single, double, drag), if any. */
  clickVerdict?(): string | null;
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
  behavior: string;
  behaviorSec: number;
  target: { x: number; y: number; z: number };
}

export interface ScoreRow {
  name: string;
  score: number;
  chance: number;
}

export interface DecisionRow {
  /** Seconds before now. */
  ago: number;
  from: string;
  to: string;
  reason: string;
  score: number;
}

/** What the fish senses, feels and is weighing up. */
export interface MindSnapshot {
  scores: ScoreRow[];
  energy: number;
  fear: number;
  curiosity: number;
  novelty: number;
  sense: string;
  /** BL and degrees off the nose; null without a pointer. */
  distanceBl: number | null;
  angleDeg: number | null;
  stillSec: number;
  pointerSpeedBl: number;
  lastKnown: { x: number; y: number; z: number } | null;
  confidence: number;
  decisions: DecisionRow[];
}

/** The fish's day: the clock and light, its slower needs, and what is in the water. */
export interface HabitsSnapshot {
  /** Local time of day, e.g. `21:34`. */
  time: string;
  mode: string;
  light: number;
  warmth: number;
  hunger: number;
  air: number;
  sleepiness: number;
  activity: number;
  pellets: number;
  bed: string;
  lastClick: string;
}

export interface PanelSnapshot {
  frame: FrameWindow;
  simTick: number;
  fish: FishSnapshot;
  mind: MindSnapshot;
  habits: HabitsSnapshot;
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
  const { body, gait, pose, behavior } = world.fish;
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
    behavior: behavior.name,
    behaviorSec: behavior.elapsed,
    target: { x: behavior.target.x, y: behavior.target.y, z: behavior.target.z },
  };
}

export function snapshotMind(world: WorldView): MindSnapshot {
  const { brain, mind, perception: p } = world.fish;
  const toDeg = 180 / Math.PI;
  return {
    scores: SCORED_BEHAVIORS.map((name) => ({
      name,
      score: brain.scores[name],
      chance: brain.chances[name],
    })),
    energy: mind.energy,
    fear: mind.fear,
    curiosity: mind.curiosity,
    novelty: mind.novelty,
    sense: p.hasPointer ? (p.present ? p.sense : 'gone') : 'no pointer',
    distanceBl: p.hasPointer ? p.distance : null,
    angleDeg: p.hasPointer ? p.angle * toDeg : null,
    stillSec: p.stillSec,
    pointerSpeedBl: p.pointerSpeed,
    lastKnown:
      p.lastKnownConfidence > 0 ? { x: p.lastKnown.x, y: p.lastKnown.y, z: p.lastKnown.z } : null,
    confidence: p.lastKnownConfidence,
    decisions: brain.log.map((entry) => ({
      ago: world.timeSec - entry.timeSec,
      from: entry.from,
      to: entry.to,
      reason: entry.reason,
      score: entry.score,
    })),
  };
}

export function snapshotHabits(world: WorldView, clickVerdict: string | null): HabitsSnapshot {
  const { mind } = world.fish;
  const day = ((world.clockSec % 86400) + 86400) % 86400;
  const hh = Math.floor(day / 3600);
  const mm = Math.floor((day % 3600) / 60);
  const bed = world.decor.perches[mind.sleepSpot];
  const s = world.schedule;
  return {
    time: `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`,
    mode: s.mode === 'sun' ? 'sun' : `timer ${s.lightsOnHour}-${s.lightsOffHour}`,
    light: world.daylight.level,
    warmth: world.daylight.warmth,
    hunger: mind.hunger,
    air: mind.air,
    sleepiness: mind.sleepiness,
    activity: world.daylight.circadian.activity,
    pellets: world.food.count,
    bed: bed ? bed.kind : 'none',
    lastClick: `${world.lastClick}${clickVerdict ? ` (${clickVerdict})` : ''}`,
  };
}

export function formatHabits(h: HabitsSnapshot): string[] {
  return [
    `day    ${h.time}  ${h.mode}  light ${h.light.toFixed(2)}  warm ${h.warmth.toFixed(2)}`,
    `needs  hunger ${h.hunger.toFixed(2)}  air ${h.air.toFixed(2)}  sleepy ${h.sleepiness.toFixed(2)}  ` +
      `active ${h.activity.toFixed(2)}`,
    `water  pellets ${h.pellets}  bed ${h.bed}  click ${h.lastClick}`,
  ];
}

const BAR_WIDTH = 10;

function bar(value: number): string {
  const filled = Math.round(Math.min(Math.max(value, 0), 1) * BAR_WIDTH);
  return '#'.repeat(filled) + '.'.repeat(BAR_WIDTH - filled);
}

const xyz = (v: { x: number; y: number; z: number }) =>
  [v.x, v.y, v.z].map((n) => n.toFixed(2)).join(', ');

export function formatMind(m: MindSnapshot, current: string): string[] {
  const width = Math.max(...m.scores.map((row) => row.name.length));
  const rows = m.scores.map((row) => {
    const mark = row.name === current ? '>' : ' ';
    const chance = `${Math.round(row.chance * 100)}%`.padStart(4);
    return `score ${mark}${row.name.padEnd(width)} ${bar(row.score)} ${row.score.toFixed(2)} ${chance}`;
  });
  const pointer =
    m.distanceBl === null || m.angleDeg === null
      ? m.sense
      : `${m.sense}  ${m.distanceBl.toFixed(1)} BL  ${m.angleDeg.toFixed(0)} deg  ` +
        `${m.pointerSpeedBl.toFixed(1)} BL/s  still ${Math.min(m.stillSec, 99).toFixed(1)} s`;
  const memory = m.lastKnown ? `(${xyz(m.lastKnown)})  conf ${m.confidence.toFixed(2)}` : 'none';
  return [
    ...rows,
    `mind   energy ${m.energy.toFixed(2)}  fear ${m.fear.toFixed(2)}  ` +
      `curious ${m.curiosity.toFixed(2)}  novelty ${m.novelty.toFixed(2)}`,
    `sense  ${pointer}`,
    `memory ${memory}`,
    '-- decisions --',
    ...m.decisions.map(
      (d) =>
        `${`-${d.ago.toFixed(1)}`.padStart(6)} s  ${d.from} > ${d.to}  ${d.reason} ${d.score.toFixed(2)}`,
    ),
  ];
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
  const target = xyz(fish.target);
  const lines = [
    `fps    ${fps.toFixed(1)}  interval ${interval}`,
    `work   ${workAvg.toFixed(2)} ms avg  ${f.workMaxMs.toFixed(2)} max`,
    `tick   ${s.simTick}  loop ${s.pauseReasons === '' ? 'running' : `paused (${s.pauseReasons})`}`,
    `fish   ${fish.gait} ${fish.speedBl.toFixed(2)} BL/s  yaw ${fish.yawDeg.toFixed(0)}  pitch ${fish.pitchDeg.toFixed(0)}`,
    `tail   ${fish.tailHz.toFixed(1)} Hz  amp ${fish.tailAmp.toFixed(2)}  thrust ${fish.thrust.toFixed(2)}`,
    `behav  ${fish.behavior} ${fish.behaviorSec.toFixed(1)} s  target (${target})`,
    ...formatMind(s.mind, fish.behavior),
    ...formatHabits(s.habits),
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
      mind: snapshotMind(sources.world),
      habits: snapshotHabits(sources.world, sources.clickVerdict?.() ?? null),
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
