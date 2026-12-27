import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  MELODY,
  MUSIC_KEY,
  PROGRESSION,
  STEP_SECONDS,
  getMusicEnabled,
  isMusicPlaying,
  layerTargets,
  musicStepSeconds,
  setMusicDanger,
  setMusicEnabled,
  setMusicScene,
  startMusic,
  stopMusic,
} from './music.js';

function fakeStorage(initial: Record<string, string> = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => void map.set(key, value),
  };
}

const sharedLog = { starts: 0, resumes: 0 };

beforeEach(() => {
  sharedLog.starts = 0;
  sharedLog.resumes = 0;
});

function installFakeAudio() {
  const log = sharedLog;
  class FakeAudioContext {
    state = 'suspended';
    currentTime = 0;
    destination = {};
    resume() {
      log.resumes += 1;
      this.state = 'running';
      return Promise.resolve();
    }
    createOscillator() {
      return {
        type: 'sine',
        frequency: {
          setValueAtTime() {},
          linearRampToValueAtTime() {},
          exponentialRampToValueAtTime() {},
        },
        connect() {},
        start() {
          log.starts += 1;
        },
        stop() {},
      };
    }
    createGain() {
      return {
        gain: {
          value: 1,
          setValueAtTime() {},
          exponentialRampToValueAtTime() {},
          setTargetAtTime() {},
        },
        connect() {},
      };
    }
    createBuffer(_channels: number, length: number) {
      return { getChannelData: () => new Float32Array(length) };
    }
    createBufferSource() {
      return {
        buffer: null,
        connect() {},
        start() {},
        stop() {},
      };
    }
  }
  const host = globalThis as { window?: unknown };
  const original = host.window;
  host.window = { AudioContext: FakeAudioContext };
  return {
    log,
    restore: () => (original === undefined ? delete host.window : (host.window = original)),
  };
}

afterEach(() => {
  stopMusic();
  vi.useRealTimers();
});

describe('background music toggle', () => {
  it('is on by default and persists turning it off', () => {
    const storage = fakeStorage();
    expect(getMusicEnabled(storage)).toBe(true);
    setMusicEnabled(false, storage);
    expect(getMusicEnabled(storage)).toBe(false);
    setMusicEnabled(true, storage);
    expect(storage.getItem(MUSIC_KEY)).toBe('on');
    expect(getMusicEnabled(storage)).toBe(true);
    const throwing = {
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('denied');
      },
    };
    expect(getMusicEnabled(throwing)).toBe(true);
    expect(() => setMusicEnabled(true, throwing)).not.toThrow();
  });

  it('schedules lead + bass oscillators on start and stops on stop', () => {
    vi.useFakeTimers();
    const { log, restore } = installFakeAudio();
    try {
      startMusic();
      expect(isMusicPlaying()).toBe(true);
      startMusic(); // idempotent while running
      vi.advanceTimersByTime(100); // scheduler tick schedules the lookahead window
      expect(log.starts).toBeGreaterThanOrEqual(2); // lead + bass scheduled
      expect(log.resumes).toBeGreaterThan(0);
      const started = log.starts;
      stopMusic();
      expect(isMusicPlaying()).toBe(false);
      vi.advanceTimersByTime(1000);
      expect(log.starts).toBe(started);
    } finally {
      restore();
    }
  });
});

describe('adaptive layers (pure mapping)', () => {
  it('menu hums the theme without drums; lobby is light; solo/versus bring full layers', () => {
    const menu = layerTargets('menu', false, true);
    expect(menu.drums).toBe(0);
    expect(menu.lead).toBeGreaterThan(0); // the tune is audible in the menu...
    expect(menu.lead).toBeLessThan(layerTargets('solo', false, true).lead); // ...but softer
    expect(menu.pad).toBeGreaterThan(0);
    const lobby = layerTargets('lobby', false, true);
    expect(lobby.drums).toBeLessThan(0.3);
    const solo = layerTargets('solo', false, true);
    expect(solo.drums).toBeGreaterThan(0.5);
    expect(solo.lead).toBeGreaterThan(0.5);
    const versus = layerTargets('versus', false, true);
    expect(versus.drums).toBeGreaterThanOrEqual(solo.drums);
  });

  it('danger layer only activates in gameplay scenes when adaptive is on', () => {
    expect(layerTargets('solo', true, true).danger).toBe(1);
    expect(layerTargets('versus', true, true).danger).toBe(1);
    expect(layerTargets('menu', true, true).danger).toBe(0);
    expect(layerTargets('lobby', true, true).danger).toBe(0);
    const staticMode = layerTargets('solo', true, false);
    expect(staticMode).toEqual({ bass: 0.9, pad: 0.8, drums: 0.85, lead: 0.9, danger: 0 });
  });

  it('scene/danger setters keep scheduling alive without restarting music', () => {
    vi.useFakeTimers();
    const { log, restore } = installFakeAudio();
    try {
      startMusic();
      setMusicScene('solo');
      setMusicDanger(true);
      vi.advanceTimersByTime(300);
      expect(isMusicPlaying()).toBe(true);
      setMusicScene('versus');
      setMusicDanger(false);
      vi.advanceTimersByTime(300);
      expect(log.starts).toBeGreaterThan(4);
      stopMusic();
      expect(isMusicPlaying()).toBe(false);
    } finally {
      restore();
    }
  });
});

describe('arrangement data (Korobeiniki, public-domain melody)', () => {
  it('is a 16-bar tune with one chord per bar', () => {
    expect(MELODY).toHaveLength(16);
    expect(PROGRESSION).toHaveLength(16);
  });

  it('fills every bar exactly: notes are in order, never overlap, and total 16 sixteenths', () => {
    MELODY.forEach((bar, index) => {
      let cursor = 0;
      for (const [at, midi, len] of bar) {
        expect(at, `bar ${index} note start`).toBeGreaterThanOrEqual(cursor);
        expect(midi).toBeGreaterThanOrEqual(60);
        expect(midi).toBeLessThanOrEqual(90);
        expect(len).toBeGreaterThan(0);
        cursor = at + len;
      }
      expect(cursor, `bar ${index} length`).toBeLessThanOrEqual(16);
      // Every bar of this tune is wall-to-wall (no rests), so it must end exactly on the bar line.
      expect(cursor, `bar ${index} fills the bar`).toBe(16);
    });
  });
});

describe('level-driven tempo (pure)', () => {
  it('menu and lobby stay at the base tempo regardless of level', () => {
    expect(musicStepSeconds('menu', 1, false)).toBe(STEP_SECONDS);
    expect(musicStepSeconds('menu', 12, true)).toBe(STEP_SECONDS);
    expect(musicStepSeconds('lobby', 8, false)).toBe(STEP_SECONDS);
  });

  it('speeds up with level and danger during play, with a ceiling', () => {
    const l1 = musicStepSeconds('solo', 1, false);
    const l5 = musicStepSeconds('solo', 5, false);
    const l13 = musicStepSeconds('solo', 13, false);
    const l50 = musicStepSeconds('solo', 50, false);
    expect(l1).toBe(STEP_SECONDS);
    expect(l5).toBeLessThan(l1);
    expect(l13).toBeLessThan(l5);
    expect(l50).toBe(l13); // capped
    expect(musicStepSeconds('versus', 5, true)).toBeLessThan(musicStepSeconds('versus', 5, false));
    expect(musicStepSeconds('solo', Number.NaN, false)).toBeGreaterThan(0);
  });
});
