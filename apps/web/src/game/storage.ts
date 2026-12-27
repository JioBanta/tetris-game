import type { RunVariant } from './variants.js';

export const HIGH_SCORE_KEY = 'tetris.highscores.v1';
/** Each run type keeps its own table; marathon keeps the original key. */
export const RECORD_KEYS: Record<RunVariant, string> = {
  marathon: HIGH_SCORE_KEY,
  sprint: 'tetris.sprint.v1',
  ultra: 'tetris.ultra.v1',
};
export const MAX_SCORES = 10;

export interface ScoreEntry {
  score: number;
  lines: number;
  level: number;
  /** ISO-8601 timestamp of the run. */
  date: string;
  /** Finishing time; present on sprint records, which rank by it. */
  timeMs?: number;
}

type StorageLike = Pick<Storage, 'getItem' | 'setItem'>;

function defaultStorage(): StorageLike | null {
  try {
    return globalThis.localStorage;
  } catch {
    return null;
  }
}

function isValidEntry(value: unknown): value is ScoreEntry {
  if (typeof value !== 'object' || value === null) return false;
  const e = value as Record<string, unknown>;
  return (
    typeof e['score'] === 'number' &&
    Number.isFinite(e['score']) &&
    typeof e['lines'] === 'number' &&
    typeof e['level'] === 'number' &&
    typeof e['date'] === 'string'
  );
}

function ranking(variant: RunVariant): (a: ScoreEntry, b: ScoreEntry) => number {
  return variant === 'sprint'
    ? (a, b) => (a.timeMs ?? Infinity) - (b.timeMs ?? Infinity)
    : (a, b) => b.score - a.score;
}

/** Load high scores, tolerating missing/corrupt data (returns []). */
export function loadScores(
  storage: StorageLike | null = defaultStorage(),
  variant: RunVariant = 'marathon',
): ScoreEntry[] {
  if (storage === null) return [];
  try {
    const raw = storage.getItem(RECORD_KEYS[variant]);
    if (raw === null) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(isValidEntry)
      .filter((e) => variant !== 'sprint' || Number.isFinite(e.timeMs))
      .sort(ranking(variant))
      .slice(0, MAX_SCORES);
  } catch {
    return [];
  }
}

/**
 * Persist a finished run. Returns the updated table and whether the new entry
 * is the all-time best. Storage failures (quota/private mode) never throw.
 */
export function saveScore(
  entry: ScoreEntry,
  storage: StorageLike | null = defaultStorage(),
  variant: RunVariant = 'marathon',
): { scores: ScoreEntry[]; isBest: boolean } {
  const scores = [...loadScores(storage, variant), entry]
    .sort(ranking(variant))
    .slice(0, MAX_SCORES);
  const isBest = scores[0] === entry;
  if (storage !== null) {
    try {
      storage.setItem(RECORD_KEYS[variant], JSON.stringify(scores));
    } catch {
      // Persistence is best-effort; gameplay must continue regardless.
    }
  }
  return { scores, isBest };
}
