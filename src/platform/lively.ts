import type { DayNightMode } from '../sim/daylight';
import { clamp } from '../sim/math';

// Lively Wallpaper calls these globals on web wallpapers. Verified against
// github.com/rocksdanister/lively (wiki "Web Guide IV/V" and the WebView2 player source).
declare global {
  interface Window {
    /** Called once per property on load, then on every change in Lively's Customise panel. */
    livelyPropertyListener?: (name: string, value: unknown) => void;
    /** Called with a JSON string `{"IsPaused": boolean}`; needs `--pause-event true` in LivelyInfo.json. */
    livelyWallpaperPlaybackChanged?: (data: string) => void;
  }
}

export interface Settings {
  fpsCap: number;
  renderScale: number;
  showDebug: boolean;
  /** Clicks feed (above the water) and tap the glass (below); off, only the Feed button works. */
  clickInteraction: boolean;
  dayNight: DayNightMode;
  /** Light timer: hours the light comes on and goes off. */
  lightsOnHour: number;
  lightsOffHour: number;
}

export type SettingName = keyof Settings;

/** Index order must match the `fpsCap` dropdown items in lively/LivelyProperties.json. */
export const FPS_CAP_CHOICES = [20, 30, 60] as const;

export const RENDER_SCALE_MIN = 0.5;
export const RENDER_SCALE_MAX = 1;

/** Index order must match the `dayNight` dropdown items. */
export const DAY_NIGHT_CHOICES: readonly DayNightMode[] = ['timer', 'sun'];

/** Lively property that is a button, not a setting: drops a pinch of food. */
export const FEED_BUTTON = 'feed';

export const DEFAULT_SETTINGS: Readonly<Settings> = {
  fpsCap: 30,
  renderScale: 1,
  showDebug: false,
  clickInteraction: true,
  dayNight: 'timer',
  lightsOnHour: 8,
  lightsOffHour: 22,
};

/** The light-timer dropdowns list the 24 hours, so the selected index is the hour. */
function toHour(value: unknown): number | null {
  const index = toNumber(value);
  return index !== null && Number.isInteger(index) && index >= 0 && index < 24 ? index : null;
}

function toNumber(value: unknown): number | null {
  const n = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  return typeof n === 'number' && Number.isFinite(n) ? n : null;
}

function toBoolean(value: unknown): boolean | null {
  if (typeof value === 'boolean') return value;
  if (value === 'true') return true;
  if (value === 'false') return false;
  return null;
}

/** Applies one Lively property to `settings`; returns the changed setting, or null if ignored. */
export function applyLivelyProperty(
  settings: Settings,
  name: string,
  value: unknown,
): SettingName | null {
  switch (name) {
    case 'fpsCap': {
      // Lively dropdowns report the selected item index.
      const index = toNumber(value);
      if (index === null || !Number.isInteger(index)) return null;
      const fps = FPS_CAP_CHOICES[index];
      if (fps === undefined) return null;
      settings.fpsCap = fps;
      return 'fpsCap';
    }
    case 'renderScale': {
      const scale = toNumber(value);
      if (scale === null) return null;
      settings.renderScale = clamp(scale, RENDER_SCALE_MIN, RENDER_SCALE_MAX);
      return 'renderScale';
    }
    case 'showDebug': {
      const show = toBoolean(value);
      if (show === null) return null;
      settings.showDebug = show;
      return 'showDebug';
    }
    case 'clickInteraction': {
      const on = toBoolean(value);
      if (on === null) return null;
      settings.clickInteraction = on;
      return 'clickInteraction';
    }
    case 'dayNight': {
      const index = toNumber(value);
      const mode = index !== null && Number.isInteger(index) ? DAY_NIGHT_CHOICES[index] : undefined;
      if (mode === undefined) return null;
      settings.dayNight = mode;
      return 'dayNight';
    }
    case 'lightsOn':
    case 'lightsOff': {
      const hour = toHour(value);
      if (hour === null) return null;
      if (name === 'lightsOn') settings.lightsOnHour = hour;
      else settings.lightsOffHour = hour;
      return name === 'lightsOn' ? 'lightsOnHour' : 'lightsOffHour';
    }
    default:
      return null;
  }
}

/** Parses Lively's playback payload; returns isPaused, or null when malformed. */
export function parsePlaybackState(data: unknown): boolean | null {
  try {
    const parsed: unknown = typeof data === 'string' ? JSON.parse(data) : data;
    if (typeof parsed === 'object' && parsed !== null && 'IsPaused' in parsed) {
      return toBoolean(parsed.IsPaused);
    }
  } catch {
    // Malformed payload: ignore.
  }
  return null;
}

export interface LivelyBridgeHandlers {
  onSettingChanged(name: SettingName, settings: Readonly<Settings>): void;
  onPlaybackChanged(paused: boolean): void;
  /** The Feed button was pressed. */
  onFeed?(): void;
  /** Sees every property call before parsing, including ignored ones (debug event log). */
  onRawProperty?(name: string, value: unknown): void;
  /** Sees every playback payload before parsing, including malformed ones. */
  onRawPlayback?(data: unknown): void;
}

export type LivelyHost = Pick<Window, 'livelyPropertyListener' | 'livelyWallpaperPlaybackChanged'>;

/** Installs the Lively globals; returns an uninstall function. Harmless outside Lively. */
export function installLivelyBridge(
  settings: Settings,
  handlers: LivelyBridgeHandlers,
  host: LivelyHost = window,
): () => void {
  host.livelyPropertyListener = (name, value) => {
    handlers.onRawProperty?.(name, value);
    // Lively skips buttons when the wallpaper loads, so every call is a real press.
    if (name === FEED_BUTTON) {
      handlers.onFeed?.();
      return;
    }
    const changed = applyLivelyProperty(settings, name, value);
    if (changed) handlers.onSettingChanged(changed, settings);
  };
  host.livelyWallpaperPlaybackChanged = (data) => {
    handlers.onRawPlayback?.(data);
    const paused = parsePlaybackState(data);
    if (paused !== null) handlers.onPlaybackChanged(paused);
  };
  return () => {
    host.livelyPropertyListener = undefined;
    host.livelyWallpaperPlaybackChanged = undefined;
  };
}
