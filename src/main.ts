import { createDebugControls } from './debug/controls';
import { createEventLog, describeValue } from './debug/event-log';
import { createDebugOverlay, isDebugRequested, type SeedInfo } from './debug/overlay';
import { watchPageEvents } from './debug/probe';
import { trackClicks } from './platform/clicks';
import { createWallClock } from './platform/clock';
import { type PointerPosition, trackPointer } from './platform/input';
import { DEFAULT_SETTINGS, installLivelyBridge, type Settings } from './platform/lively';
import { createLoop, pauseWhenHidden } from './platform/loop';
import { createSafeStorage, type SafeStorage } from './platform/storage';
import { createRenderer } from './render/renderer';
import { isAsleep } from './sim/habits';
import { type Vec3, vec3 } from './sim/vec3';
import { createWorld, type SimInput, stepWorld, type World } from './sim/world';

const SIM_HZ = 10;
const SEED_KEY = 'bettabyte.seed';
/** A sleeping fish barely moves: the loop drops to this rate until it wakes (ADR 0004). */
const SLEEP_FPS = 20;
const MAX_CLICKS = 4;

/**
 * `?at=HH:MM` starts the preview at that time of day (today), for looking at night or dusk
 * without waiting. Returns the target as hours since 1970 in local time, or null.
 */
function parseStartTime(search: string): number | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(new URLSearchParams(search).get('at') ?? '');
  if (!match) return null;
  const hours = Number(match[1]) + Number(match[2]) / 60;
  if (hours >= 24) return null;
  const now = new Date();
  const midnightLocal = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) / 3_600_000;
  return midnightLocal + hours;
}

/** Copies the wallpaper's light settings into the sim (an input, like the pointer). */
function applySchedule(world: World, settings: Readonly<Settings>): void {
  world.schedule.mode = settings.dayNight;
  world.schedule.lightsOnHour = settings.lightsOnHour;
  world.schedule.lightsOffHour = settings.lightsOffHour;
}

/** `?seed=N` wins; otherwise reuse the stored seed so the same fish returns each launch. */
function resolveSeed(storage: SafeStorage, search: string): SeedInfo {
  const isSeed = (value: string | null): value is string => value !== null && /^\d+$/.test(value);
  const fromUrl = new URLSearchParams(search).get('seed');
  if (isSeed(fromUrl)) return { value: Number(fromUrl) >>> 0, source: 'url', persisted: null };
  const stored = storage.get(SEED_KEY);
  if (isSeed(stored)) return { value: Number(stored) >>> 0, source: 'stored', persisted: null };
  const value = crypto.getRandomValues(new Uint32Array(1))[0] ?? 1;
  return { value, source: 'new', persisted: storage.set(SEED_KEY, String(value)) };
}

function main(): void {
  const canvas = document.querySelector<HTMLCanvasElement>('#scene');
  if (!canvas) throw new Error('BettaByte: #scene canvas not found');

  const settings: Settings = { ...DEFAULT_SETTINGS };
  const debugFromUrl = isDebugRequested(location.search);
  const storage = createSafeStorage();
  const events = createEventLog();
  watchPageEvents(events);

  const seed = resolveSeed(storage, location.search);
  const clock = createWallClock();
  const startAt = parseStartTime(location.search);
  if (startAt !== null) clock.setOffsetHours(startAt - clock.read().clockSec / 3600);
  const world = createWorld(seed.value, {
    clockSec: clock.read().clockSec,
    utcOffsetMin: clock.read().utcOffsetMin,
  });
  applySchedule(world, settings);
  const renderer = createRenderer(canvas, { renderScale: settings.renderScale });
  const pointer = trackPointer(window);
  const clicks = trackClicks(window);
  const glassPoint = vec3();
  const clickPositions: PointerPosition[] = [];
  const clickPool: Vec3[] = Array.from({ length: MAX_CLICKS }, () => vec3());
  const clickPoints: Vec3[] = [];
  let feedPresses = 0;
  const simInput: { -readonly [K in keyof SimInput]: SimInput[K] } = {
    pointer: null,
    pointerTravel: 0,
    clockSec: 0,
    utcOffsetMin: 0,
    clicks: clickPoints,
    feedPresses: 0,
  };
  const step = (dtSec: number) => {
    const nowMs = performance.now();
    const p = pointer.position;
    simInput.pointer = p ? renderer.pointerToGlass(p.x, p.y, world.bounds, glassPoint) : null;
    simInput.pointerTravel =
      pointer.takeTravel(nowMs, dtSec) * renderer.glassUnitsPerPixel(world.bounds);
    clickPoints.length = 0;
    const count = clicks.filter.take(nowMs, clickPositions);
    if (settings.clickInteraction) {
      for (let i = 0; i < Math.min(count, MAX_CLICKS); i++) {
        const c = clickPositions[i] as PointerPosition;
        clickPoints.push(renderer.clickToGlass(c.x, c.y, world.bounds, clickPool[i] as Vec3));
      }
    }
    simInput.feedPresses = feedPresses;
    feedPresses = 0;
    // Fast-forwarding (debug only) runs several sim steps per tick, each with its own time.
    const repeats = clock.speed;
    for (let i = 0; i < repeats; i++) {
      const now = clock.tick(dtSec);
      simInput.clockSec = now.clockSec;
      simInput.utcOffsetMin = now.utcOffsetMin;
      stepWorld(world, dtSec, simInput);
      simInput.pointerTravel = 0;
      clickPoints.length = 0;
      simInput.feedPresses = 0;
    }
    // A settled sleeper needs no more than 20 fps (ADR 0004); full rate again once it stirs.
    const fps = isAsleep(world.fish.behavior)
      ? Math.min(settings.fpsCap, SLEEP_FPS)
      : settings.fpsCap;
    if (fps !== loopFps) {
      loopFps = fps;
      loop.setFpsCap(fps);
    }
  };
  let loopFps = settings.fpsCap;

  const loop = createLoop({
    simHz: SIM_HZ,
    fpsCap: settings.fpsCap,
    step,
    render: (alpha) => renderer.render(world, alpha, world.timeSec + (alpha - 1) / SIM_HZ),
    onFrame: (stats) => overlay.recordFrame(stats.workMs),
    onPauseChanged: (reasons) =>
      events.push(
        'loop',
        reasons.size === 0 ? 'running' : `paused ${[...reasons].join(',')}`,
        Date.now(),
      ),
  });

  const overlay = createDebugOverlay(
    {
      renderStats: renderer.stats,
      seed,
      world,
      pauseReasons: () => loop.pauseReasons,
      clickVerdict: () => clicks.filter.lastVerdict,
    },
    events,
    document.body,
  );
  // Sliders only with ?debug: on the wallpaper a click on them would also reach the desktop.
  const controls = debugFromUrl ? createDebugControls(world, clock, document.body) : null;
  const syncDebug = () => {
    const visible = debugFromUrl || settings.showDebug;
    overlay.setVisible(visible);
    controls?.setVisible(visible);
    renderer.setDebugVisible(visible);
  };
  syncDebug();

  installLivelyBridge(settings, {
    onSettingChanged(name) {
      switch (name) {
        case 'fpsCap':
          loopFps = settings.fpsCap;
          loop.setFpsCap(settings.fpsCap);
          break;
        case 'dayNight':
        case 'lightsOnHour':
        case 'lightsOffHour':
          applySchedule(world, settings);
          break;
        case 'renderScale':
          renderer.setRenderScale(settings.renderScale);
          break;
        case 'showDebug':
          syncDebug();
          break;
      }
    },
    onPlaybackChanged(paused) {
      loop.setPaused('lively', paused);
    },
    onFeed() {
      feedPresses += 1;
    },
    onRawProperty(name, value) {
      events.push('lively-prop', `${name} = ${describeValue(value)}`, Date.now());
    },
    onRawPlayback(data) {
      events.push('lively-playback', describeValue(data), Date.now());
    },
  });

  if (debugFromUrl) {
    // Lets tooling (tests in a browser, an agent checking a change) run the sim ahead and
    // poke at it: `bettabyteDebug.run(60)` steps a minute at once.
    Object.assign(window, {
      bettabyteDebug: {
        world,
        run(seconds: number) {
          // Fast-forward so the clock moves with the steps, as the speed slider does.
          const speed = clock.speed;
          clock.setSpeed(10);
          for (let i = 0; i < Math.round((seconds * SIM_HZ) / 10); i++) step(1 / SIM_HZ);
          clock.setSpeed(speed);
        },
        /** Hides the panel, sliders and tank markers for a clean screenshot. */
        clean(on = true) {
          overlay.setVisible(!on);
          controls?.setVisible(!on);
          renderer.setDebugVisible(!on);
        },
      },
    });
  }
  pauseWhenHidden(loop, document);
  window.addEventListener('resize', () => renderer.resize());
  loop.start();
}

main();
