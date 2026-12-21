import { beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { playSoundAt, resetSoundTiming, SOUND_KEY, getSoundMuted, setSoundMuted } from './sound.js';

const log = { oscStarts: 0, noiseStarts: 0, peaks: [] as number[], resumes: 0 };

class FakeAudioContext {
  state = 'suspended';
  currentTime = 0;
  sampleRate = 8000;
  destination = {};
  resume() {
    log.resumes += 1;
    this.state = 'running';
    return Promise.resolve();
  }
  createGain() {
    return {
      gain: {
        value: 1,
        setValueAtTime() {},
        exponentialRampToValueAtTime(value: number) {
          log.peaks.push(value);
        },
        linearRampToValueAtTime() {},
        setTargetAtTime() {},
      },
      connect() {},
    };
  }
  createOscillator() {
    return {
      type: 'sine',
      frequency: { setValueAtTime() {}, linearRampToValueAtTime() {} },
      connect() {},
      start() {
        log.oscStarts += 1;
      },
      stop() {},
    };
  }
  createBuffer(_channels: number, length: number) {
    return { getChannelData: () => new Float32Array(length) };
  }
  createBufferSource() {
    return {
      buffer: null,
      connect() {},
      start() {
        log.noiseStarts += 1;
      },
      stop() {},
    };
  }
}

beforeAll(() => {
  (globalThis as { window?: unknown }).window = { AudioContext: FakeAudioContext };
});

beforeEach(() => {
  log.oscStarts = 0;
  log.noiseStarts = 0;
  log.peaks.length = 0;
  resetSoundTiming();
});

function fakeStorage(initial: Record<string, string> = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => void map.set(key, value),
  };
}

describe('sound mute preference', () => {
  it('defaults to unmuted and round-trips the persisted flag', () => {
    const storage = fakeStorage();
    expect(getSoundMuted(storage)).toBe(false);
    setSoundMuted(true, storage);
    expect(storage.getItem(SOUND_KEY)).toBe('muted');
    expect(getSoundMuted(storage)).toBe(true);
    setSoundMuted(false, storage);
    expect(getSoundMuted(storage)).toBe(false);
  });

  it('survives missing or throwing storage', () => {
    const throwing = {
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('denied');
      },
    };
    expect(getSoundMuted(null)).toBe(false);
    expect(getSoundMuted(throwing)).toBe(false);
    expect(() => setSoundMuted(true, throwing)).not.toThrow();
  });
});

describe('refined SFX synthesis and timing', () => {
  it('resumes the shared context and schedules oscillators + noise with audible peaks', () => {
    playSoundAt('hardDrop', 1000);
    expect(log.resumes).toBeGreaterThan(0);
    expect(log.oscStarts).toBeGreaterThanOrEqual(2);
    expect(log.noiseStarts).toBeGreaterThanOrEqual(1);
    expect(Math.max(...log.peaks)).toBeGreaterThan(0.2);
    expect(Math.max(...log.peaks)).toBeLessThanOrEqual(0.5);
  });

  it('dedupes placement lock after a hard drop, then allows normal locks later', () => {
    playSoundAt('hardDrop', 0);
    const afterDrop = log.oscStarts;
    playSoundAt('lock', 10);
    expect(log.oscStarts).toBe(afterDrop); // suppressed (same physical action)
    playSoundAt('lock', 60); // beyond the 55 ms guard
    expect(log.oscStarts).toBeGreaterThan(afterDrop);
  });

  it('throttles frequent sounds (move/softDrop) but not distinct pitches', () => {
    playSoundAt('move', 0);
    const a = log.oscStarts;
    playSoundAt('move', 10);
    expect(log.oscStarts).toBe(a); // cooldown 26 ms
    playSoundAt('move', 30);
    expect(log.oscStarts).toBeGreaterThan(a);
    const b = log.oscStarts;
    playSoundAt('rotateCw', 30); // different sound, same instant: allowed
    expect(log.oscStarts).toBeGreaterThan(b);
    playSoundAt('softDrop', 0);
    const c = log.oscStarts;
    playSoundAt('softDrop', 20);
    expect(log.oscStarts).toBe(c);
  });

  it('keeps all sounds short and bounded (no long tails / clipping)', () => {
    for (const name of [
      'move',
      'rotateCw',
      'rotateCcw',
      'softDrop',
      'lock',
      'hardDrop',
      'hold',
      'spawn',
      'clear',
      'tetris',
      'combo',
      'level',
      'garbage',
      'countdown',
      'go',
      'gameOver',
      'win',
      'lose',
      'draw',
      'start',
    ] as const) {
      resetSoundTiming();
      log.peaks.length = 0;
      const before = log.oscStarts + log.noiseStarts;
      playSoundAt(name, 0);
      expect(log.oscStarts + log.noiseStarts, `${name} makes sound`).toBeGreaterThan(before);
      expect(Math.max(...log.peaks), `${name} peak`).toBeLessThanOrEqual(0.5);
    }
  });

  it('scales clears with lines and lifts combos, within the peak bound', () => {
    const notesFor = (variant: number): number => {
      resetSoundTiming();
      log.peaks.length = 0;
      const before = log.oscStarts;
      playSoundAt('clear', 0, variant);
      expect(Math.max(...log.peaks)).toBeLessThanOrEqual(0.5);
      return log.oscStarts - before;
    };
    const single = notesFor(1);
    const triple = notesFor(3);
    expect(triple).toBeGreaterThan(single); // longer rising run for bigger clears

    // Out-of-range variants are clamped rather than producing NaN/inf pitches.
    for (const variant of [0, -3, 99, Number.NaN]) {
      resetSoundTiming();
      expect(() => playSoundAt('combo', 0, variant)).not.toThrow();
      expect(() => playSoundAt('clear', 0, variant)).not.toThrow();
    }
  });
});
