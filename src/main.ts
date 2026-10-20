import { createDebugOverlay, isDebugRequested } from './debug/overlay';
import { trackPointer } from './platform/input';
import { DEFAULT_SETTINGS, installLivelyBridge, type Settings } from './platform/lively';
import { createLoop, pauseWhenHidden } from './platform/loop';
import { createSafeStorage, type SafeStorage } from './platform/storage';
import { createRenderer } from './render/renderer';
import { createWorld, stepWorld } from './sim/world';

const SIM_HZ = 10;
const SEED_KEY = 'bettabyte.seed';

/** `?seed=N` wins; otherwise reuse the stored seed so the same fish returns each launch. */
function resolveSeed(storage: SafeStorage, search: string): number {
  const isSeed = (value: string | null): value is string => value !== null && /^\d+$/.test(value);
  const fromUrl = new URLSearchParams(search).get('seed');
  if (isSeed(fromUrl)) return Number(fromUrl) >>> 0;
  const stored = storage.get(SEED_KEY);
  if (isSeed(stored)) return Number(stored) >>> 0;
  const seed = crypto.getRandomValues(new Uint32Array(1))[0] ?? 1;
  storage.set(SEED_KEY, String(seed));
  return seed;
}

function main(): void {
  const canvas = document.querySelector<HTMLCanvasElement>('#scene');
  if (!canvas) throw new Error('BettaByte: #scene canvas not found');

  const settings: Settings = { ...DEFAULT_SETTINGS };
  const debugFromUrl = isDebugRequested(location.search);
  const storage = createSafeStorage();

  const world = createWorld(resolveSeed(storage, location.search));
  const renderer = createRenderer(canvas, { renderScale: settings.renderScale });
  const pointer = trackPointer(window);
  const overlay = createDebugOverlay(document.body);
  overlay.setVisible(debugFromUrl || settings.showDebug);

  const loop = createLoop({
    simHz: SIM_HZ,
    fpsCap: settings.fpsCap,
    step: (dtSec) => stepWorld(world, dtSec, { pointer: pointer.position }),
    render: (alpha) => renderer.render(world, alpha, world.timeSec + (alpha - 1) / SIM_HZ),
    onFrame: (stats) => overlay.recordFrame(stats.timeMs, stats.workMs, world.tick),
  });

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
          overlay.setVisible(debugFromUrl || settings.showDebug);
          break;
      }
    },
    onPlaybackChanged(paused) {
      loop.setPaused('lively', paused);
    },
  });

  pauseWhenHidden(loop, document);
  window.addEventListener('resize', () => renderer.resize());
  loop.start();
}

main();
