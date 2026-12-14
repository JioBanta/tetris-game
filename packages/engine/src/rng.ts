import { PIECE_TYPES } from './pieces.js';
import type { PieceType } from './types.js';

/**
 * mulberry32 PRNG: tiny, fast, seedable, and identical on every JS platform.
 * The state is a single uint32 carried inside GameState, so a game is fully
 * described (and reproducible) by { seed + action/timing inputs }.
 */
export function nextRandom(state: { value: number }): number {
  state.value = (state.value + 0x6d2b79f5) >>> 0;
  let t = state.value;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

/** One shuffled 7-bag: every piece type exactly once, Fisher–Yates. */
export function nextBag(rng: { value: number }): PieceType[] {
  const bag: PieceType[] = [...PIECE_TYPES];
  for (let i = bag.length - 1; i > 0; i -= 1) {
    const j = Math.floor(nextRandom(rng) * (i + 1));
    const tmp = bag[i]!;
    bag[i] = bag[j]!;
    bag[j] = tmp;
  }
  return bag;
}
