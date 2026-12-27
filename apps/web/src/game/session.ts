import {
  applyAction,
  canShift,
  createGame,
  update,
  type GameAction,
  type GameEvent,
  type GameState,
} from '@tetris/engine';

import { DEFAULT_HANDLING, type Handling } from './handling.js';
import { KeyRepeat, type HorizontalDir } from './keyRepeat.js';
import { SPRINT_LINES, ULTRA_MS, type RunVariant } from './variants.js';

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

/** Why a run ended: topped out, sprint target reached, or ultra clock expired. */
export type RunOutcome = 'topout' | 'goal' | 'timeup';

export interface SessionOptions {
  /** Injectable for tests; defaults to a random uint32 seed per run. */
  seedFactory?: () => number;
  /** Called exactly once when a run ends, however it ends (see `outcome`). */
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
  variant: RunVariant = 'marathon';
  /** Set when the run ends. */
  outcome: RunOutcome | null = null;

  readonly #seedFactory: () => number;
  readonly #onGameOver?: (state: GameState) => void;
  readonly #onAction?: (action: GameAction, info: { moved: boolean; rotated: boolean }) => void;

  #lastNow: number | null = null;

  #keyRepeat = new KeyRepeat(DAS_MS, ARR_MS);
  #softDropFactor = DEFAULT_HANDLING.softDropFactor;
  readonly #heldCodes = new Set<string>();
  /** Events produced by key-initiated actions (for presentation feedback). */
  #actionEvents: GameEvent[] = [];

  constructor(options: SessionOptions = {}) {
    this.#seedFactory = options.seedFactory ?? (() => Math.floor(Math.random() * 2 ** 32));
    this.#onGameOver = options.onGameOver;
    this.#onAction = options.onAction;
    this.state = createGame(this.#seedFactory());
  }

  /** Apply the player's handling preferences, now and to later runs. */
  setHandling(handling: Handling): void {
    this.#clearHeldInput();
    this.#keyRepeat = new KeyRepeat(handling.dasMs, handling.arrMs);
    this.#softDropFactor = handling.softDropFactor;
    this.state.softDropFactor = handling.softDropFactor;
  }

  #newState(): GameState {
    const state = createGame(this.#seedFactory());
    state.softDropFactor = this.#softDropFactor;
    return state;
  }

  start(nowMs?: number): void {
    this.state = this.#newState();
    this.phase = 'playing';
    this.elapsedMs = 0;
    this.outcome = null;
    this.#lastNow = nowMs ?? null;
    this.#clearHeldInput();
  }

  /** Choose the run type; ignored while a run is in progress. */
  select(variant: RunVariant): void {
    if (this.phase !== 'idle') return;
    this.variant = variant;
  }

  /** Abandon the run without recording it and return to the menu. */
  quit(): void {
    this.state = this.#newState();
    this.phase = 'idle';
    this.elapsedMs = 0;
    this.outcome = null;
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

    let dt = Math.min(Math.max(rawDt, 0), MAX_FRAME_MS);
    if (this.variant === 'ultra') dt = Math.min(dt, ULTRA_MS - this.elapsedMs);
    this.elapsedMs += dt;
    this.#processAutoRepeat(nowMs);
    const events = update(this.state, dt);
    this.#checkRunEnd();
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
    this.#checkRunEnd();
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
      // Stop at walls: an instant (0ms) repeat would otherwise spin in place.
      if (!canShift(this.state, dir === 'left' ? -1 : 1)) return false;
      this.#act(DIR_ACTION[dir]);
      return this.phase === 'playing';
    });
  }

  #clearHeldInput(): void {
    this.#keyRepeat.clear();
    this.#heldCodes.clear();
  }

  #checkRunEnd(): void {
    if (this.phase !== 'playing') return;
    const outcome = this.#outcomeNow();
    if (outcome === null) return;
    this.outcome = outcome;
    this.phase = 'gameover';
    this.#clearHeldInput();
    this.#onGameOver?.(this.state);
  }

  #outcomeNow(): RunOutcome | null {
    if (this.variant === 'sprint' && this.state.lines >= SPRINT_LINES) return 'goal';
    if (this.state.gameOver) return 'topout';
    if (this.variant === 'ultra' && this.elapsedMs >= ULTRA_MS) return 'timeup';
    return null;
  }
}
