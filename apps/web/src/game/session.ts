import {
  applyAction,
  createGame,
  update,
  type GameAction,
  type GameEvent,
  type GameState,
} from '@tetris/engine';

import { KeyRepeat, type HorizontalDir } from './keyRepeat.js';

/**
 * Phase 3 input policy (presentation layer only — the engine stays
 * frame/device-independent, see docs/ARCHITECTURE.md §7):
 * DAS 150ms before auto-repeat starts, then ARR ≈ every 33ms (~30 cells/s).
 */
export const DAS_MS = 150;
export const ARR_MS = 33;
/** Upper bound applied to any single frame delta (tab-switch safety). */
export const MAX_FRAME_MS = 100;

export type Phase = 'idle' | 'playing' | 'paused' | 'gameover';

export interface SessionOptions {
  /** Injectable for tests; defaults to a random uint32 seed per run. */
  seedFactory?: () => number;
  /** Called exactly once when a run ends by game over. */
  onGameOver?: (state: GameState) => void;
  /** Presentation hook for accepted key/action inputs (e.g. movement sounds). */
  onAction?: (action: GameAction, info: { moved: boolean; rotated: boolean }) => void;
}

const DIR_ACTION: Record<HorizontalDir, GameAction> = { left: 'moveLeft', right: 'moveRight' };

/**
 * Single-player session: owns one engine GameState plus phase/input/loop state.
 * Framework- and DOM-independent (timestamps are passed in), so the timing and
 * DAS/ARR behaviour are unit-testable without a browser. The Svelte shell feeds
 * it requestAnimationFrame timestamps and renders its state to Canvas.
 */
export class GameSession {
  state: GameState;
  phase: Phase = 'idle';
  /** Milliseconds spent in the 'playing' phase. */
  elapsedMs = 0;

  readonly #seedFactory: () => number;
  readonly #onGameOver?: (state: GameState) => void;
  readonly #onAction?: (action: GameAction, info: { moved: boolean; rotated: boolean }) => void;

  #lastNow: number | null = null;
  #gameOverNotified = false;

  readonly #keyRepeat = new KeyRepeat(DAS_MS, ARR_MS);
  readonly #heldCodes = new Set<string>();
  /** Events produced by key-initiated actions (for presentation feedback). */
  #actionEvents: GameEvent[] = [];

  constructor(options: SessionOptions = {}) {
    this.#seedFactory = options.seedFactory ?? (() => Math.floor(Math.random() * 2 ** 32));
    this.#onGameOver = options.onGameOver;
    this.#onAction = options.onAction;
    this.state = createGame(this.#seedFactory());
  }

  start(nowMs?: number): void {
    this.state = createGame(this.#seedFactory());
    this.phase = 'playing';
    this.elapsedMs = 0;
    this.#gameOverNotified = false;
    this.#lastNow = nowMs ?? null;
    this.#clearHeldInput();
  }

  pause(): void {
    if (this.phase !== 'playing') return;
    this.phase = 'paused';
    this.#clearHeldInput();
    if (!this.state.gameOver) applyAction(this.state, 'softDropOff');
  }

  resume(nowMs?: number): void {
    if (this.phase !== 'paused') return;
    this.phase = 'playing';
    // Restart the clock so the paused interval never becomes one huge dt.
    this.#lastNow = nowMs ?? null;
  }

  /** Blur / tab-hidden safety: pause and drop all held keys. */
  autoPause(): void {
    this.pause();
  }

  /** Advance the game by one frame at timestamp nowMs. Returns engine events. */
  tick(nowMs: number): GameEvent[] {
    if (this.#lastNow === null) {
      this.#lastNow = nowMs;
      return [];
    }
    const rawDt = nowMs - this.#lastNow;
    this.#lastNow = nowMs;
    if (this.phase !== 'playing') return [];

    const dt = Math.min(Math.max(rawDt, 0), MAX_FRAME_MS);
    this.elapsedMs += dt;
    this.#processAutoRepeat(nowMs);
    const events = update(this.state, dt);
    this.#checkGameOver();
    return events;
  }

  /**
   * Handle a keydown. Returns true when the key is consumed by the game
   * (caller should preventDefault). Repeat events are ignored.
   */
  keyDown(code: string, nowMs: number): boolean {
    const consumed = this.#isGameKey(code) || code === 'Space' || code.startsWith('Arrow');
    if (!consumed || this.#heldCodes.has(code)) return consumed;
    this.#heldCodes.add(code);

    switch (code) {
      case 'ArrowLeft':
        this.#pressDirection('left', nowMs);
        break;
      case 'ArrowRight':
        this.#pressDirection('right', nowMs);
        break;
      case 'ArrowDown':
        if (this.phase === 'playing') applyAction(this.state, 'softDropOn');
        break;
      case 'ArrowUp':
      case 'KeyX':
        this.#act('rotateCw');
        break;
      case 'KeyZ':
        this.#act('rotateCcw');
        break;
      case 'Space':
        if (this.phase === 'playing') this.#act('hardDrop');
        else if (this.phase === 'idle' || this.phase === 'gameover') this.start(nowMs);
        break;
      case 'Enter':
        if (this.phase === 'idle' || this.phase === 'gameover') this.start(nowMs);
        else if (this.phase === 'paused') this.resume(nowMs);
        break;
      case 'KeyC':
      case 'ShiftLeft':
      case 'ShiftRight':
        this.#act('hold');
        break;
      case 'KeyP':
      case 'Escape':
        if (this.phase === 'playing') this.pause();
        else if (this.phase === 'paused') this.resume(nowMs);
        break;
      case 'KeyR':
        if (this.phase !== 'idle') this.start(nowMs);
        break;
    }
    this.#checkGameOver();
    return true;
  }

  keyUp(code: string, nowMs: number = performance.now()): void {
    this.#heldCodes.delete(code);
    if (code === 'ArrowLeft') this.#releaseDirection('left', nowMs);
    if (code === 'ArrowRight') this.#releaseDirection('right', nowMs);
    if (code === 'ArrowDown' && this.phase === 'playing') applyAction(this.state, 'softDropOff');
  }

  #isGameKey(code: string): boolean {
    return [
      'ArrowLeft',
      'ArrowRight',
      'ArrowDown',
      'ArrowUp',
      'KeyX',
      'KeyZ',
      'KeyC',
      'ShiftLeft',
      'ShiftRight',
      'KeyP',
      'KeyR',
      'Escape',
      'Enter',
    ].includes(code);
  }

  /** Drain engine events produced by key-initiated actions since the last call. */
  drainEvents(): GameEvent[] {
    const events = this.#actionEvents;
    this.#actionEvents = [];
    return events;
  }

  #act(action: GameAction): GameEvent[] {
    if (this.phase !== 'playing') return [];
    const beforeX = this.state.active?.x;
    const beforeY = this.state.active?.y;
    const beforeRot = this.state.active?.rotation;
    const events = applyAction(this.state, action);
    if (this.#onAction !== undefined) {
      const after = this.state.active;
      this.#onAction(action, {
        moved: beforeX !== after?.x || beforeY !== after?.y,
        rotated: beforeRot !== after?.rotation,
      });
    }
    this.#actionEvents.push(...events);
    if (this.#actionEvents.length > 100) {
      this.#actionEvents.splice(0, this.#actionEvents.length - 100);
    }
    return events;
  }

  #pressDirection(dir: HorizontalDir, nowMs: number): void {
    if (this.phase !== 'playing') return;
    if (this.#keyRepeat.press(dir, nowMs)) this.#act(DIR_ACTION[dir]); // immediate first step
  }

  #releaseDirection(dir: HorizontalDir, nowMs: number): void {
    const fallback = this.#keyRepeat.release(dir, nowMs);
    if (fallback !== null && this.phase === 'playing') this.#act(DIR_ACTION[fallback]);
  }

  #processAutoRepeat(nowMs: number): void {
    this.#keyRepeat.tick(nowMs, (dir) => {
      this.#act(DIR_ACTION[dir]);
      return this.phase === 'playing';
    });
  }

  #clearHeldInput(): void {
    this.#keyRepeat.clear();
    this.#heldCodes.clear();
  }

  #checkGameOver(): void {
    if (this.phase === 'playing' && this.state.gameOver && !this.#gameOverNotified) {
      this.#gameOverNotified = true;
      this.phase = 'gameover';
      this.#clearHeldInput();
      this.#onGameOver?.(this.state);
    }
  }
}
