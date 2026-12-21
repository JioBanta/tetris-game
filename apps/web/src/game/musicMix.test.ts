import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  isMusicPlaying,
  renderMusicOffline,
  setMusicDanger,
  setMusicLevel,
  setMusicScene,
  startMusic,
  stopMusic,
} from './music.js';

// Separate file: audio.ts keeps one shared AudioContext per module, so this
// richer fake must be the first (and only) context created in its module graph.

afterEach(() => {
  stopMusic();
  vi.useRealTimers();
});

/** A fuller fake: every optional node the real mix uses (filters, delay, reverb, periodic wave). */
function installFullFakeAudio() {
  const clock = { now: 0 };
  const counts = { osc: 0, filters: 0, delays: 0, waves: 0, convolvers: 0, errors: 0 };
  const param = () => ({
    value: 0,
    setValueAtTime() {},
    linearRampToValueAtTime() {},
    exponentialRampToValueAtTime() {},
    setTargetAtTime() {},
  });
  const node = () => ({ connect() {} });
  class FullFakeContext {
    state = 'running';
    get currentTime() {
      return clock.now;
    }
    sampleRate = 8000;
    destination = {};
    resume() {
      return Promise.resolve();
    }
    createGain() {
      return { ...node(), gain: param() };
    }
    createOscillator() {
      counts.osc += 1;
      return {
        ...node(),
        type: 'sine',
        frequency: param(),
        detune: param(),
        setPeriodicWave() {},
        start() {},
        stop() {},
      };
    }
    createBiquadFilter() {
      counts.filters += 1;
      return { ...node(), type: 'lowpass', frequency: param(), Q: param() };
    }
    createDelay() {
      counts.delays += 1;
      return { ...node(), delayTime: param() };
    }
    createPeriodicWave() {
      counts.waves += 1;
      return {};
    }
    createConvolver() {
      counts.convolvers += 1;
      return { ...node(), buffer: null };
    }
    createDynamicsCompressor() {
      return {
        ...node(),
        threshold: param(),
        knee: param(),
        ratio: param(),
        attack: param(),
        release: param(),
      };
    }
    createBuffer(_channels: number, length: number) {
      return { getChannelData: () => new Float32Array(length) };
    }
    createBufferSource() {
      return { ...node(), buffer: null, start() {}, stop() {} };
    }
  }
  const host = globalThis as { window?: unknown };
  const original = host.window;
  host.window = { AudioContext: FullFakeContext };
  return {
    counts,
    clock,
    restore: () => (original === undefined ? delete host.window : (host.window = original)),
  };
}

describe('full-feature mix path', () => {
  it('builds filters, echo, pulse waves and reverb and plays every scene without throwing', () => {
    vi.useFakeTimers();
    const { counts, clock, restore } = installFullFakeAudio();
    try {
      startMusic();
      for (const scene of ['menu', 'lobby', 'solo', 'versus'] as const) {
        setMusicScene(scene);
        setMusicLevel(7);
        setMusicDanger(scene === 'solo' || scene === 'versus');
        clock.now += 1.2; // the audio clock moves with the scheduler timer
        vi.advanceTimersByTime(1200);
      }
      expect(isMusicPlaying()).toBe(true);
      expect(counts.osc).toBeGreaterThan(20);
      expect(counts.filters).toBeGreaterThan(10);
      expect(counts.delays).toBe(1);
      expect(counts.waves).toBe(2); // 25% and 12.5% pulse
      expect(counts.convolvers).toBe(1);
    } finally {
      restore();
    }
  });

  it('renders the same arrangement offline into any context (deterministic voice count)', () => {
    const { counts, restore } = installFullFakeAudio();
    try {
      const ctx = new (
        globalThis as unknown as { window: { AudioContext: new () => BaseAudioContext } }
      ).window.AudioContext();
      renderMusicOffline(ctx, { scene: 'solo', steps: 64 });
      const first = counts.osc;
      expect(first).toBeGreaterThan(50);
      counts.osc = 0;
      renderMusicOffline(ctx, { scene: 'solo', steps: 64 });
      expect(counts.osc).toBe(first); // same input, same score
      counts.osc = 0;
      renderMusicOffline(ctx, { scene: 'menu', steps: 64 });
      expect(counts.osc).toBeLessThan(first); // no drums/arp/danger in the menu
    } finally {
      restore();
    }
  });
});
