import { applyAction, createGame, update, type GameAction, type GameState } from '@tetris/engine';
import type {
  MatchEndInfo,
  MatchSnapshot,
  MatchStartInfo,
  PlayerPublicState,
} from '@tetris/protocol';

import { KeyRepeat, type HorizontalDir } from '../game/keyRepeat.js';

/** Client-side input policy, matching the single-player feel. */
export const MATCH_DAS_MS = 150;
export const MATCH_ARR_MS = 33;
const MAX_FRAME_MS = 100;

const DIR_ACTION: Record<HorizontalDir, GameAction> = { left: 'moveLeft', right: 'moveRight' };

export interface MatchControllerOptions {
  myId: string;
  sendInput: (seq: number, action: GameAction) => void;
}

/**
 * Client half of the authoritative match model.
 *
 * - Applies local inputs immediately to a predicted GameState (responsive feel).
 * - On every server snapshot, replaces that state with the authoritative one
 *   and replays only unacknowledged inputs (seq > lastInputSeq).
 * - Sequences continue from the server's `lastInputSeq`, so resumes/reloads
 *   never re-issue already-consumed sequence numbers.
 * - Never derives scores, garbage, or results locally; those come from the
 *   server's snapshot/result events.
 */
export class MatchController {
  state: GameState;
  me: PlayerPublicState | null = null;
  opponent: PlayerPublicState | null = null;
  result: MatchEndInfo | null = null;
  countdownEndsAt = 0;
  countdownMs = 0;

  readonly #myId: string;
  readonly #sendInput: (seq: number, action: GameAction) => void;
  readonly #keyRepeat = new KeyRepeat(MATCH_DAS_MS, MATCH_ARR_MS);

  #seq = 0;
  #pending: { seq: number; action: GameAction }[] = [];
  #forcedLive = false;
  #lastNow: number | null = null;
  #lastSnapshotTick = -1;
  #matchKey: string | null = null;

  readonly #heldCodes = new Set<string>();

  constructor(options: MatchControllerOptions) {
    this.#myId = options.myId;
    this.#sendInput = options.sendInput;
    this.state = createGame(0);
    this.state.gameOver = true;
  }

  /** Identity of the match this controller is currently bound to. */
  get matchKey(): string | null {
    return this.#matchKey;
  }

  /** Fresh predicted state for a new match (initial, rematch, or replay after resume). */
  begin(info: MatchStartInfo): void {
    this.#matchKey = `${info.seed}:${info.startAt}`;
    this.state = createGame(info.seed);
    this.me = null;
    this.opponent = null;
    this.result = null;
    this.countdownMs = info.countdownMs;
    this.countdownEndsAt = Date.now() + info.countdownMs;
    this.#forcedLive = false;
    this.#lastNow = null;
    this.#seq = 0;
    this.#pending = [];
    this.#lastSnapshotTick = -1;
    this.#clearHeld();
  }

  onSnapshot(snapshot: MatchSnapshot): void {
    // Snapshots for one match arrive in tick order; ignore any stale re-delivery.
    if (snapshot.tick < this.#lastSnapshotTick) return;
    this.#lastSnapshotTick = snapshot.tick;
    // Snapshots only exist once the server simulation is running.
    this.#forcedLive = true;
    this.me = snapshot.players.find((p) => p.id === this.#myId) ?? null;
    this.opponent = snapshot.players.find((p) => p.id !== this.#myId) ?? null;
    this.state = snapshot.self.state;
    // Continue sequencing from the authoritative counter (critical after
    // reload/resume, where a fresh controller starts at 0).
    this.#seq = Math.max(this.#seq, snapshot.self.lastInputSeq);
    this.#pending = this.#pending.filter((entry) => entry.seq > snapshot.self.lastInputSeq);
    for (const entry of this.#pending) applyAction(this.state, entry.action);
  }

  /** Re-send unacknowledged local inputs after a socket reconnect (server dedupes by seq). */
  resendPending(send: (seq: number, action: GameAction) => void): void {
    for (const entry of this.#pending) send(entry.seq, entry.action);
  }

  setResult(result: MatchEndInfo): void {
    this.result = result;
    this.#clearHeld();
  }

  get live(): boolean {
    return this.#forcedLive || Date.now() >= this.countdownEndsAt;
  }

  /** Whole seconds left before the simulation starts (same clock as `live`). */
  remainingCountdown(): number {
    return Math.max(0, Math.ceil((this.countdownEndsAt - Date.now()) / 1000));
  }

  /** One animation frame: predict gravity/lock progression and auto-repeat. */
  tick(now: number): void {
    if (this.result !== null) return;
    if (!this.live) {
      this.#lastNow = now;
      return;
    }
    if (this.#lastNow === null) {
      this.#lastNow = now;
      return;
    }
    const dt = Math.min(Math.max(now - this.#lastNow, 0), MAX_FRAME_MS);
    this.#lastNow = now;
    this.#processAutoRepeat(now);
    update(this.state, dt);
  }

  keyDown(code: string, now: number): boolean {
    if (!this.live || this.result !== null) return this.#isGameKey(code);
    if (!this.#isGameKey(code) || this.#heldCodes.has(code)) return this.#isGameKey(code);
    this.#heldCodes.add(code);

    switch (code) {
      case 'ArrowLeft':
        this.#pressDirection('left', now);
        break;
      case 'ArrowRight':
        this.#pressDirection('right', now);
        break;
      case 'ArrowDown':
        this.#act('softDropOn');
        break;
      case 'ArrowUp':
      case 'KeyX':
        this.#act('rotateCw');
        break;
      case 'KeyZ':
        this.#act('rotateCcw');
        break;
      case 'Space':
        this.#act('hardDrop');
        break;
      case 'KeyC':
      case 'ShiftLeft':
      case 'ShiftRight':
        this.#act('hold');
        break;
    }
    return true;
  }

  keyUp(code: string, nowMs: number = performance.now()): void {
    this.#heldCodes.delete(code);
    if (code === 'ArrowDown' && this.live && this.result === null) this.#act('softDropOff');
    if (code === 'ArrowLeft') this.#releaseDirection('left', nowMs);
    if (code === 'ArrowRight') this.#releaseDirection('right', nowMs);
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
      'Space',
    ].includes(code);
  }

  #act(action: GameAction): void {
    applyAction(this.state, action);
    this.#seq += 1;
    this.#pending.push({ seq: this.#seq, action });
    this.#sendInput(this.#seq, action);
  }

  #pressDirection(dir: HorizontalDir, now: number): void {
    if (this.#keyRepeat.press(dir, now)) this.#act(DIR_ACTION[dir]);
  }

  #releaseDirection(dir: HorizontalDir, now: number): void {
    const fallback = this.#keyRepeat.release(dir, now);
    if (fallback !== null && this.live && this.result === null) this.#act(DIR_ACTION[fallback]);
  }

  #processAutoRepeat(now: number): void {
    this.#keyRepeat.tick(now, (dir) => {
      this.#act(DIR_ACTION[dir]);
      return true;
    });
  }

  #clearHeld(): void {
    this.#heldCodes.clear();
    this.#keyRepeat.clear();
  }
}
