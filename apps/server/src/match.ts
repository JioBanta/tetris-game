import {
  applyAction,
  createGame,
  getActiveCells,
  getVisibleBoard,
  queueGarbage,
  SOFT_DROP_FACTORS,
  update,
  type GameAction,
  type GameEvent,
  type GameState,
} from '@tetris/engine';
import type { MatchEndInfo, MatchSnapshot, PlayerPublicState } from '@tetris/protocol';

/** Fixed server tick. All simulation advances by exactly this step. */
export const MATCH_TICK_MS = 50;
/** Snapshot broadcast cadence: every N ticks (20Hz sim -> 10Hz snapshots). */
export const SNAPSHOT_EVERY_TICKS = 2;
/** Input flood guard per player per rolling second. */
const MAX_INPUTS_PER_SECOND = 120;

/** Garbage per cleared line count (1..4) before bonuses. */
const ATTACK_BASE = [0, 0, 1, 2, 4] as const;
/** T-spins send more than plain clears of the same size. */
const SPIN_ATTACK = { full: [0, 2, 4, 6], mini: [0, 0, 1] } as const;

const VALID_ACTIONS: ReadonlySet<string> = new Set<GameAction>([
  'moveLeft',
  'moveRight',
  'rotateCw',
  'rotateCcw',
  'softDropOn',
  'softDropOff',
  'hardDrop',
  'hold',
]);

export interface MatchOptions {
  roomCode: string;
  playerIds: [string, string];
  seed: number;
  tickMs?: number;
  startAt?: number;
}

interface IncomingChunk {
  rows: number;
  hole: number;
}

interface MatchPlayer {
  id: string;
  state: GameState;
  lastInputSeq: number;
  rateWindowStart: number;
  rateWindowCount: number;
  /**
   * Attacks that have not reached the board yet. They are flushed into the
   * engine queue right after this player's next lock, so outgoing attacks can
   * still cancel them and garbage never lands mid-piece.
   */
  incoming: IncomingChunk[];
}

/**
 * Authoritative 1v1 match simulation (no socket imports; unit-tested directly).
 *
 * The server owns both GameStates. Clients predict locally and reconcile
 * against `snapshotFor()` data. Inputs are strictly sequenced per player;
 * duplicates and out-of-order arrivals are ignored. Garbage is computed here
 * from the clearing player's own engine events — never from client reports.
 */
export class Match {
  readonly roomCode: string;
  readonly seed: number;
  readonly tickMs: number;
  readonly startAt: number;

  readonly #players: MatchPlayer[];
  #holeRng: number;
  #started = false;
  #ended = false;
  #result: MatchEndInfo | null = null;
  #tickCount = 0;

  constructor(options: MatchOptions) {
    this.roomCode = options.roomCode;
    this.seed = options.seed;
    this.tickMs = options.tickMs ?? MATCH_TICK_MS;
    this.startAt = options.startAt ?? 0;
    this.#holeRng = (options.seed ^ 0x9e3779b9) >>> 0;
    const startedAt = 0;
    this.#players = options.playerIds.map((id) => ({
      id,
      state: createGame(options.seed),
      lastInputSeq: 0,
      rateWindowStart: startedAt,
      rateWindowCount: 0,
      incoming: [],
    }));
  }

  get started(): boolean {
    return this.#started;
  }

  get ended(): boolean {
    return this.#ended;
  }

  get result(): MatchEndInfo | null {
    return this.#result;
  }

  get tickCount(): number {
    return this.#tickCount;
  }

  get playerIds(): [string, string] {
    return [this.#players[0]!.id, this.#players[1]!.id];
  }

  /** Test/debug access to the authoritative state. */
  stateOf(playerId: string): GameState | null {
    return this.#players.find((p) => p.id === playerId)?.state ?? null;
  }

  start(): void {
    if (this.#ended) return;
    this.#started = true;
  }

  /**
   * Apply one sequenced input. Returns 'ok' when applied, 'ignored' for
   * duplicate/out-of-order/rate-limited inputs, 'rejected' for malformed
   * payloads (still never throws).
   */
  applyInput(playerId: string, seq: unknown, action: unknown): 'ok' | 'ignored' | 'rejected' {
    if (typeof seq !== 'number' || !Number.isInteger(seq) || seq <= 0) return 'rejected';
    if (typeof action !== 'string' || !VALID_ACTIONS.has(action)) return 'rejected';
    if (!this.#started || this.#ended) return 'ignored';

    const player = this.#players.find((p) => p.id === playerId);
    if (player === undefined) return 'ignored';
    if (player.state.gameOver) return 'ignored';

    const now = this.#clockMs();
    if (now - player.rateWindowStart >= 1000) {
      player.rateWindowStart = now;
      player.rateWindowCount = 0;
    }
    player.rateWindowCount += 1;
    if (player.rateWindowCount > MAX_INPUTS_PER_SECOND) return 'ignored';

    if (seq <= player.lastInputSeq) return 'ignored';
    player.lastInputSeq = seq;

    const events = applyAction(player.state, action as GameAction);
    this.#processEvents(player, events);
    this.#checkEnd();
    return 'ok';
  }

  /** Apply a player's soft drop preference; unknown values are refused. */
  setSoftDrop(playerId: string, factor: unknown): boolean {
    if (typeof factor !== 'number' || !SOFT_DROP_FACTORS.includes(factor)) return false;
    const player = this.#players.find((p) => p.id === playerId);
    if (player === undefined) return false;
    player.state.softDropFactor = factor;
    return true;
  }

  /** Advance both simulations by exactly one fixed tick. */
  tick(): void {
    if (!this.#started || this.#ended) return;
    for (const player of this.#players) {
      if (player.state.gameOver) continue;
      const events = update(player.state, this.tickMs);
      this.#processEvents(player, events);
    }
    this.#tickCount += 1;
    this.#checkEnd();
  }

  /** End the match because `loserId` left or exceeded the reconnect grace. */
  forfeit(loserId: string): void {
    if (this.#ended) return;
    if (!this.#players.some((p) => p.id === loserId)) return;
    const winner = this.#players.find((p) => p.id !== loserId);
    this.#finish(winner?.id ?? null, 'forfeit');
  }

  snapshotFor(viewerId: string): MatchSnapshot {
    const viewer = this.#players.find((p) => p.id === viewerId) ?? this.#players[0]!;
    return {
      tick: this.#tickCount,
      tickMs: this.tickMs,
      startAt: this.startAt,
      players: this.#players.map((p) => this.#publicState(p)),
      self: {
        lastInputSeq: viewer.lastInputSeq,
        state: viewer.state,
      },
    };
  }

  #publicState(player: MatchPlayer): PlayerPublicState {
    const state = player.state;
    const cells = getActiveCells(state)
      .filter((c) => c.y >= 4)
      .map((c) => ({ x: c.x, y: c.y - 4 }));
    return {
      id: player.id,
      score: state.score,
      lines: state.lines,
      level: state.level,
      pieces: state.piecesPlaced,
      board: getVisibleBoard(state).map((row) => row.map((cell) => cell ?? '.').join('')),
      activeCells: cells.length > 0 ? cells : null,
      activeType: cells.length > 0 ? (state.active?.type ?? null) : null,
      hold: state.hold,
      next: state.next.slice(0, 3),
      gameOver: state.gameOver,
      incomingGarbage:
        player.incoming.reduce((sum, chunk) => sum + chunk.rows, 0) +
        state.garbageQueue.reduce((sum, chunk) => sum + chunk.rows, 0),
    };
  }

  #processEvents(player: MatchPlayer, events: GameEvent[]): void {
    const opponent = this.#players.find((p) => p.id !== player.id);
    let locked = false;
    for (const event of events) {
      if (event.type === 'lineClear') {
        if (opponent === undefined) continue;
        const table: readonly number[] = event.spin ? SPIN_ATTACK[event.spin] : ATTACK_BASE;
        const base = table[event.lines] ?? 0;
        const combo = Math.min(Math.max(0, player.state.comboStreak - 1), 3);
        const backToBack = event.backToBack ? 1 : 0;
        const attack = base + combo + backToBack;
        if (attack <= 0) continue;
        const remainder = this.#cancelIncoming(player, attack);
        if (remainder > 0) this.#enqueueIncoming(opponent, remainder, this.#nextHole());
      } else if (event.type === 'lock') {
        locked = true;
      }
    }
    // Only after this lock's own clears have cancelled incoming garbage does
    // the remainder flush into the engine queue (landing on the NEXT lock).
    if (locked) this.#flushIncoming(player);
  }

  #cancelIncoming(player: MatchPlayer, rows: number): number {
    let remaining = Math.max(0, Math.floor(rows));
    for (const chunk of player.incoming) {
      if (remaining === 0) break;
      const take = Math.min(chunk.rows, remaining);
      chunk.rows -= take;
      remaining -= take;
    }
    player.incoming = player.incoming.filter((chunk) => chunk.rows > 0);
    return remaining;
  }

  #enqueueIncoming(player: MatchPlayer, rows: number, hole: number): void {
    const queued = player.incoming.reduce((sum, chunk) => sum + chunk.rows, 0);
    const accepted = Math.min(Math.floor(rows), 8 - queued);
    if (accepted > 0) player.incoming.push({ rows: accepted, hole });
  }

  #flushIncoming(player: MatchPlayer): void {
    for (const chunk of player.incoming) {
      queueGarbage(player.state, chunk.rows, chunk.hole);
    }
    player.incoming = [];
  }

  #nextHole(): number {
    this.#holeRng = (Math.imul(this.#holeRng, 1664525) + 1013904223) >>> 0;
    return this.#holeRng % 10;
  }

  #checkEnd(): void {
    if (this.#ended) return;
    const topped = this.#players.filter((p) => p.state.gameOver);
    if (topped.length === 0) return;
    if (topped.length === 2) {
      this.#finish(null, 'draw');
      return;
    }
    const winner = this.#players.find((p) => !p.state.gameOver);
    this.#finish(winner?.id ?? null, 'topOut');
  }

  #finish(winnerId: string | null, reason: MatchEndInfo['reason']): void {
    if (this.#ended) return;
    this.#ended = true;
    this.#result = {
      winnerId,
      reason,
      stats: this.#players.map((p) => ({
        id: p.id,
        score: p.state.score,
        lines: p.state.lines,
        level: p.state.level,
      })),
    };
  }

  #clockMs(): number {
    return this.#tickCount * this.tickMs;
  }
}
