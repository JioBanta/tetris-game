import { describe, expect, it } from 'vitest';

import {
  AUDIO_KEY,
  DEFAULT_AUDIO,
  getAudioSettings,
  readAudioSettings,
  updateAudioSettings,
} from './audio.js';

function fakeStorage(initial: Record<string, string> = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => void map.set(key, value),
  };
}

describe('audio settings (volumes + adaptive, persisted)', () => {
  it('defaults are sane and missing/corrupt/throwing storage is tolerated', () => {
    expect(readAudioSettings(fakeStorage())).toEqual(DEFAULT_AUDIO);
    expect(readAudioSettings(fakeStorage({ [AUDIO_KEY]: 'not json' }))).toEqual(DEFAULT_AUDIO);
    expect(readAudioSettings(fakeStorage({ [AUDIO_KEY]: '{"master":4,"music":-2}' }))).toEqual({
      ...DEFAULT_AUDIO,
      master: 1,
      music: 0,
    });
    const throwing = {
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('denied');
      },
    };
    expect(readAudioSettings(throwing)).toEqual(DEFAULT_AUDIO);
    expect(() => updateAudioSettings({ master: 0.5 }, throwing)).not.toThrow();
  });

  it('clamps, persists and reloads volume + adaptive updates', () => {
    const storage = fakeStorage();
    const updated = updateAudioSettings(
      { master: 0.4, music: 2, sfx: -1, adaptive: false },
      storage,
    );
    expect(updated).toEqual({ master: 0.4, music: 1, sfx: 0, adaptive: false });
    expect(getAudioSettings()).toEqual({ master: 0.4, music: 1, sfx: 0, adaptive: false });
    expect(readAudioSettings(storage)).toEqual(updated);
    // Restore defaults in the module cache for any later test.
    updateAudioSettings(DEFAULT_AUDIO, fakeStorage());
  });
});
