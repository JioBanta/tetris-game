export type HorizontalDir = 'left' | 'right';

/**
 * Shared DAS/ARR timing for held horizontal movement (single-player and
 * multiplayer prediction use the same policy). DOM- and engine-independent:
 * timestamps are passed in, actions are emitted by the caller.
 *
 * - First press acts immediately (caller emits the step when press() returns true).
 * - Repeats start after dasMs and then fire every arrMs.
 * - Pressing the opposite direction takes over immediately; releasing it falls
 *   back to the still-held direction (release() returns it so the caller steps).
 */
export class KeyRepeat {
  readonly #held = new Set<HorizontalDir>();
  #active: HorizontalDir | null = null;
  #dasStart = 0;
  #nextRepeatAt = 0;

  constructor(
    readonly dasMs: number,
    readonly arrMs: number,
  ) {}

  /** Returns true when this press became the active direction (caller steps once). */
  press(dir: HorizontalDir, nowMs: number): boolean {
    if (this.#held.has(dir)) return false;
    this.#held.add(dir);
    this.#active = dir;
    this.#dasStart = nowMs;
    this.#nextRepeatAt = nowMs + this.dasMs;
    return true;
  }

  /** Returns the direction to step into when falling back to a still-held key. */
  release(dir: HorizontalDir, nowMs: number): HorizontalDir | null {
    this.#held.delete(dir);
    if (this.#active !== dir) return null;
    const other: HorizontalDir = dir === 'left' ? 'right' : 'left';
    if (this.#held.has(other)) {
      this.#active = other;
      this.#dasStart = nowMs;
      this.#nextRepeatAt = nowMs + this.dasMs;
      return other;
    }
    this.#active = null;
    return null;
  }

  /**
   * Emit auto-repeat steps due at nowMs. `onRepeat` returns false to stop
   * repeating early (e.g. the game ended mid-repeat).
   */
  tick(nowMs: number, onRepeat: (dir: HorizontalDir) => boolean): void {
    const dir = this.#active;
    if (dir === null || !this.#held.has(dir) || nowMs < this.#dasStart + this.dasMs) return;
    let guard = 0;
    while (nowMs >= this.#nextRepeatAt && guard < 20) {
      const keepGoing = onRepeat(dir);
      this.#nextRepeatAt += this.arrMs;
      guard += 1;
      if (!keepGoing) break;
    }
    if (guard >= 20) this.#nextRepeatAt = nowMs + this.arrMs;
  }

  clear(): void {
    this.#held.clear();
    this.#active = null;
  }

  get activeDirection(): HorizontalDir | null {
    return this.#active;
  }
}
