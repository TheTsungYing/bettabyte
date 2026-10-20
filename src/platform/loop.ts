export type PauseReason = 'hidden' | 'lively';

export interface FrameScheduler {
  request(callback: (timeMs: number) => void): number;
  cancel(handle: number): void;
  now(): number;
}

export interface FrameStats {
  timeMs: number;
  /** CPU time spent on sim steps + render this frame. */
  workMs: number;
  steps: number;
}

export interface LoopOptions {
  simHz: number;
  /** Max rendered frames per second; 0 or less means uncapped. */
  fpsCap: number;
  step(dtSec: number): void;
  /** alpha in [0, 1): progress from the previous sim tick to the latest one. */
  render(alpha: number, timeMs: number): void;
  onFrame?(stats: FrameStats): void;
  /** Called whenever the set of active pause reasons changes. */
  onPauseChanged?(reasons: ReadonlySet<PauseReason>): void;
  scheduler?: FrameScheduler;
  maxStepsPerFrame?: number;
}

export interface Loop {
  start(): void;
  stop(): void;
  setFpsCap(fps: number): void;
  setPaused(reason: PauseReason, paused: boolean): void;
  readonly paused: boolean;
  readonly pauseReasons: ReadonlySet<PauseReason>;
}

// rAF timestamps jitter slightly; without slack a 30 fps cap on a 60 Hz display drops to 20 fps.
const FRAME_SLACK_MS = 2;
// Long stalls (debugger, sleep) are not replayed as a burst of sim steps.
const MAX_FRAME_GAP_MS = 250;

const browserScheduler: FrameScheduler = {
  request: (callback) => requestAnimationFrame(callback),
  cancel: (handle) => cancelAnimationFrame(handle),
  now: () => performance.now(),
};

function frameIntervalMs(fps: number): number {
  return Number.isFinite(fps) && fps > 0 ? 1000 / fps : 0;
}

/** Fixed-rate simulation with an fps-capped render loop driven by requestAnimationFrame. */
export function createLoop(options: LoopOptions): Loop {
  const scheduler = options.scheduler ?? browserScheduler;
  const stepMs = 1000 / options.simHz;
  const stepSec = 1 / options.simHz;
  const maxSteps = options.maxStepsPerFrame ?? 5;
  const pauseReasons = new Set<PauseReason>();

  let minFrameMs = frameIntervalMs(options.fpsCap);
  let running = false;
  let handle: number | null = null;
  let lastFrameMs: number | null = null;
  let lastRenderMs = 0;
  let accumulatorMs = 0;

  const isActive = () => running && pauseReasons.size === 0;

  function schedule(): void {
    if (handle === null && isActive()) handle = scheduler.request(frame);
  }

  function unschedule(): void {
    if (handle !== null) scheduler.cancel(handle);
    handle = null;
  }

  function frame(nowMs: number): void {
    handle = null;
    if (!isActive()) return;
    schedule();

    if (lastFrameMs === null) {
      lastFrameMs = nowMs;
      lastRenderMs = nowMs - minFrameMs;
    }
    if (nowMs - lastRenderMs < minFrameMs - FRAME_SLACK_MS) return;
    lastRenderMs = Math.max(lastRenderMs + minFrameMs, nowMs - minFrameMs);

    const workStart = scheduler.now();
    accumulatorMs += Math.min(Math.max(nowMs - lastFrameMs, 0), MAX_FRAME_GAP_MS);
    lastFrameMs = nowMs;

    let steps = 0;
    while (accumulatorMs >= stepMs && steps < maxSteps) {
      options.step(stepSec);
      accumulatorMs -= stepMs;
      steps++;
    }
    if (accumulatorMs >= stepMs) accumulatorMs %= stepMs;

    options.render(accumulatorMs / stepMs, nowMs);
    options.onFrame?.({ timeMs: nowMs, workMs: scheduler.now() - workStart, steps });
  }

  return {
    start() {
      if (running) return;
      running = true;
      lastFrameMs = null;
      schedule();
    },
    stop() {
      running = false;
      unschedule();
    },
    setFpsCap(fps) {
      minFrameMs = frameIntervalMs(fps);
    },
    setPaused(reason, paused) {
      const wasActive = isActive();
      if (pauseReasons.has(reason) === paused) return;
      if (paused) pauseReasons.add(reason);
      else pauseReasons.delete(reason);
      options.onPauseChanged?.(pauseReasons);
      if (wasActive && !isActive()) unschedule();
      if (!wasActive && isActive()) {
        // Resume from "now" instead of replaying the paused interval.
        lastFrameMs = null;
        schedule();
      }
    },
    get paused() {
      return pauseReasons.size > 0;
    },
    get pauseReasons() {
      return pauseReasons;
    },
  };
}

/** Pauses the loop while the page is hidden (minimised, other virtual desktop, etc.). */
export function pauseWhenHidden(
  loop: Pick<Loop, 'setPaused'>,
  doc: Pick<Document, 'visibilityState' | 'addEventListener' | 'removeEventListener'> = document,
): () => void {
  const sync = () => loop.setPaused('hidden', doc.visibilityState === 'hidden');
  sync();
  doc.addEventListener('visibilitychange', sync);
  return () => doc.removeEventListener('visibilitychange', sync);
}
