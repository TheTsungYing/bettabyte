import { describe, expect, it } from 'vitest';
import {
  applyLivelyProperty,
  DEFAULT_SETTINGS,
  installLivelyBridge,
  type LivelyHost,
  parsePlaybackState,
  type SettingName,
  type Settings,
} from './lively';

const fresh = (): Settings => ({ ...DEFAULT_SETTINGS });

describe('applyLivelyProperty', () => {
  it('maps the fpsCap dropdown index to fps', () => {
    const settings = fresh();
    expect(applyLivelyProperty(settings, 'fpsCap', 0)).toBe('fpsCap');
    expect(settings.fpsCap).toBe(20);
    applyLivelyProperty(settings, 'fpsCap', 2);
    expect(settings.fpsCap).toBe(60);
  });

  it('rejects out-of-range or non-integer dropdown indices', () => {
    const settings = fresh();
    expect(applyLivelyProperty(settings, 'fpsCap', 3)).toBeNull();
    expect(applyLivelyProperty(settings, 'fpsCap', 1.5)).toBeNull();
    expect(applyLivelyProperty(settings, 'fpsCap', 'abc')).toBeNull();
    expect(settings.fpsCap).toBe(DEFAULT_SETTINGS.fpsCap);
  });

  it('clamps renderScale into [0.5, 1]', () => {
    const settings = fresh();
    applyLivelyProperty(settings, 'renderScale', 0.75);
    expect(settings.renderScale).toBe(0.75);
    applyLivelyProperty(settings, 'renderScale', 4);
    expect(settings.renderScale).toBe(1);
    applyLivelyProperty(settings, 'renderScale', '0.1');
    expect(settings.renderScale).toBe(0.5);
  });

  it('reads showDebug booleans and ignores unknown properties', () => {
    const settings = fresh();
    expect(applyLivelyProperty(settings, 'showDebug', true)).toBe('showDebug');
    expect(settings.showDebug).toBe(true);
    expect(applyLivelyProperty(settings, 'showDebug', 'nope')).toBeNull();
    expect(applyLivelyProperty(settings, 'somethingElse', 1)).toBeNull();
  });
});

describe('parsePlaybackState', () => {
  it('parses the Lively JSON payload', () => {
    expect(parsePlaybackState('{"IsPaused": true}')).toBe(true);
    expect(parsePlaybackState('{\n  "IsPaused": false\n}')).toBe(false);
  });

  it('returns null for malformed payloads', () => {
    expect(parsePlaybackState('not json')).toBeNull();
    expect(parsePlaybackState('{}')).toBeNull();
    expect(parsePlaybackState(undefined)).toBeNull();
  });
});

describe('installLivelyBridge', () => {
  it('routes Lively callbacks to handlers and uninstalls cleanly', () => {
    const host: LivelyHost = {};
    const settings = fresh();
    const changes: SettingName[] = [];
    const playback: boolean[] = [];
    const uninstall = installLivelyBridge(
      settings,
      {
        onSettingChanged: (name) => changes.push(name),
        onPlaybackChanged: (paused) => playback.push(paused),
      },
      host,
    );

    host.livelyPropertyListener?.('fpsCap', 2);
    host.livelyPropertyListener?.('unknown', 1);
    host.livelyWallpaperPlaybackChanged?.('{"IsPaused": true}');

    expect(changes).toEqual(['fpsCap']);
    expect(settings.fpsCap).toBe(60);
    expect(playback).toEqual([true]);

    uninstall();
    expect(host.livelyPropertyListener).toBeUndefined();
    expect(host.livelyWallpaperPlaybackChanged).toBeUndefined();
  });

  it('passes every raw call to the optional observers, including ignored ones', () => {
    const host: LivelyHost = {};
    const raw: unknown[][] = [];
    installLivelyBridge(
      fresh(),
      {
        onSettingChanged: () => {},
        onPlaybackChanged: () => {},
        onRawProperty: (name, value) => raw.push(['property', name, value]),
        onRawPlayback: (data) => raw.push(['playback', data]),
      },
      host,
    );

    host.livelyPropertyListener?.('unknown', 0.5);
    host.livelyWallpaperPlaybackChanged?.('garbage');

    expect(raw).toEqual([
      ['property', 'unknown', 0.5],
      ['playback', 'garbage'],
    ]);
  });
});
