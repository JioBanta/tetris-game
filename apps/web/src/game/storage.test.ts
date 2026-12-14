import { describe, expect, it } from 'vitest';

import { HIGH_SCORE_KEY, loadScores, saveScore, type ScoreEntry } from './storage.js';

function fakeStorage(initial: Record<string, string> = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
    map,
  };
}

const entry = (score: number): ScoreEntry => ({
  score,
  lines: score / 100,
  level: 1,
  date: '2026-12-14T00:00:00.000Z',
});

describe('high-score storage', () => {
  it('round-trips scores sorted descending, best flagged', () => {
    const storage = fakeStorage();
    saveScore(entry(300), storage);
    const { scores, isBest } = saveScore(entry(500), storage);
    expect(scores.map((s) => s.score)).toEqual([500, 300]);
    expect(isBest).toBe(true);
    expect(loadScores(storage).map((s) => s.score)).toEqual([500, 300]);
  });

  it('a non-best score is not flagged best', () => {
    const storage = fakeStorage();
    saveScore(entry(900), storage);
    expect(saveScore(entry(100), storage).isBest).toBe(false);
  });

  it('tolerates missing and corrupt stored data', () => {
    expect(loadScores(fakeStorage())).toEqual([]);
    expect(loadScores(fakeStorage({ [HIGH_SCORE_KEY]: 'not json' }))).toEqual([]);
    expect(loadScores(fakeStorage({ [HIGH_SCORE_KEY]: '{"a":1}' }))).toEqual([]);
    expect(loadScores(fakeStorage({ [HIGH_SCORE_KEY]: '[{"score":"x"}]' }))).toEqual([]);
  });

  it('keeps at most 10 entries', () => {
    const storage = fakeStorage();
    for (let i = 1; i <= 15; i += 1) saveScore(entry(i * 100), storage);
    const scores = loadScores(storage);
    expect(scores).toHaveLength(10);
    expect(scores[0]!.score).toBe(1500);
  });

  it('survives a throwing storage backend', () => {
    const storage = {
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('denied');
      },
    };
    expect(loadScores(storage)).toEqual([]);
    expect(() => saveScore(entry(100), storage)).not.toThrow();
  });
});
