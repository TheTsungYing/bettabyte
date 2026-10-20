import { createDebugControls } from './debug/controls';
import { createEventLog, describeValue } from './debug/event-log';
import { createDebugOverlay, isDebugRequested, type SeedInfo } from './debug/overlay';
import { watchPageEvents } from './debug/probe';
import { trackPointer } from './platform/input';
import { DEFAULT_SETTINGS, installLivelyBridge, type Settings } from './platform/lively';
import { createLoop, pauseWhenHidden } from './platform/loop';
import { createSafeStorage, type SafeStorage } from './platform/storage';
import { createRenderer } from './render/renderer';
import { vec3 } from './sim/vec3';
import { createWorld, type SimInput, stepWorld } from './sim/world';

const SIM_HZ = 10;
const SEED_KEY = 'bettabyte.seed';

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
  const world = createWorld(seed.value);
  const renderer = createRenderer(canvas, { renderScale: settings.renderScale });
  const pointer = trackPointer(window);
  const glassPoint = vec3();
  const simInput: { -readonly [K in keyof SimInput]: SimInput[K] } = {
    pointer: null,
    pointerTravel: 0,
  };
  const step = (dtSec: number) => {
    const p = pointer.position;
    simInput.pointer = p ? renderer.pointerToGlass(p.x, p.y, world.bounds, glassPoint) : null;
    simInput.pointerTravel =
      pointer.takeTravel(performance.now(), dtSec) * renderer.glassUnitsPerPixel(world.bounds);
    stepWorld(world, dtSec, simInput);
  };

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
    },
    events,
    document.body,
  );
  // Sliders only with ?debug: on the wallpaper a click on them would also reach the desktop.
  const controls = debugFromUrl ? createDebugControls(world, document.body) : null;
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
          loop.setFpsCap(settings.fpsCap);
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
    onRawProperty(name, value) {
      events.push('lively-prop', `${name} = ${describeValue(value)}`, Date.now());
    },
    onRawPlayback(data) {
      events.push('lively-playback', describeValue(data), Date.now());
    },
  });

  pauseWhenHidden(loop, document);
  window.addEventListener('resize', () => renderer.resize());
  loop.start();
}

main();
