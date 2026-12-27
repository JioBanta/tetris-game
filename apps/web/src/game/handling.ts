/** Player-adjustable input feel: key repeat and soft drop speed. */
import { SOFT_DROP_FACTOR, SOFT_DROP_FACTORS } from '@tetris/engine';

export interface Handling {
  /** Delay before a held left/right key starts repeating. */
  dasMs: number;
  /** Time between repeats; 0 jumps straight to the wall. */
  arrMs: number;
  softDropFactor: number;
}

export const HANDLING_KEY = 'tetris.handling.v1';
export const DAS_RANGE = { min: 50, max: 300 } as const;
export const ARR_RANGE = { min: 0, max: 100 } as const;
export const DEFAULT_HANDLING: Handling = {
  dasMs: 150,
  arrMs: 33,
  softDropFactor: SOFT_DROP_FACTOR,
};

type StorageLike = Pick<Storage, 'getItem' | 'setItem'>;

function defaultStorage(): StorageLike | null {
  try {
    return globalThis.localStorage;
  } catch {
    return null;
  }
}

function within(value: unknown, range: { min: number; max: number }, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.min(range.max, Math.max(range.min, Math.round(value)));
}

/** Stored preferences, falling back per field on missing or invalid data. */
export function loadHandling(storage: StorageLike | null = defaultStorage()): Handling {
  try {
    const parsed = JSON.parse(storage?.getItem(HANDLING_KEY) ?? '{}') as Partial<Handling> | null;
    const factor = parsed?.softDropFactor;
    return {
      dasMs: within(parsed?.dasMs, DAS_RANGE, DEFAULT_HANDLING.dasMs),
      arrMs: within(parsed?.arrMs, ARR_RANGE, DEFAULT_HANDLING.arrMs),
      softDropFactor:
        typeof factor === 'number' && SOFT_DROP_FACTORS.includes(factor)
          ? factor
          : DEFAULT_HANDLING.softDropFactor,
    };
  } catch {
    return { ...DEFAULT_HANDLING };
  }
}

export function saveHandling(
  handling: Handling,
  storage: StorageLike | null = defaultStorage(),
): void {
  try {
    storage?.setItem(HANDLING_KEY, JSON.stringify(handling));
  } catch {
    // Best-effort preference.
  }
}
