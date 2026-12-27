/**
 * @tetris/protocol — wire contract shared by apps/web and apps/server.
 *
 * Defines event names, payloads, room limits, and error codes so client and
 * server cannot drift. Phase 4 covers rooms/lobby/ready/start signalling only;
 * in-match gameplay synchronization arrives in Phase 5.
 */
export const PROTOCOL_VERSION = 2;

/** Max players per private room (1v1). */
export const ROOM_CAPACITY = 2;
/** Room codes are Crockford-style base32 without ambiguous characters. */
export const ROOM_CODE_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
export const ROOM_CODE_LENGTH = 6;
/** A seat is held this long after its socket disconnects. */
export const RECONNECT_GRACE_MS = 30_000;
/** Idle rooms (no joins/leaves/ready changes) are reaped after this. */
export const ROOM_IDLE_TTL_MS = 15 * 60_000;

import type { GameAction, GameState, PieceType } from '@tetris/engine';

export type { GameAction, GameState, PieceType } from '@tetris/engine';

export type RoomPhase = 'lobby' | 'playing' | 'matchEnd';

export interface PlayerSnapshot {
  id: string;
  host: boolean;
  ready: boolean;
  connected: boolean;
}

export interface RoomSnapshot {
  code: string;
  phase: RoomPhase;
  players: PlayerSnapshot[];
}

export type MpErrorCode =
  | 'BAD_REQUEST'
  | 'ROOM_NOT_FOUND'
  | 'ROOM_FULL'
  | 'ROOM_STARTED'
  | 'INVALID_SESSION'
  | 'NOT_IN_ROOM';

export interface MpError {
  code: MpErrorCode;
  message: string;
}

export interface SessionInfo {
  code: string;
  playerId: string;
  /** Secret reconnect token; shown only to its owner. */
  token: string;
  room: RoomSnapshot;
}

export interface MatchStartInfo {
  seed: number;
  /** Server clock timestamp at which simulation begins (after the countdown). */
  startAt: number;
  /** Countdown length in ms, for display. */
  countdownMs: number;
}

/** Opponent-facing (and self stats) state, derived strictly server-side. */
export interface PlayerPublicState {
  id: string;
  score: number;
  lines: number;
  level: number;
  pieces: number;
  /** 20 visible rows, 10 chars each: '.', a piece letter, or 'G' garbage. */
  board: string[];
  /** Visible active-piece cells, or null when no piece is falling. */
  activeCells: { x: number; y: number }[] | null;
  activeType: PieceType | null;
  hold: PieceType | null;
  next: PieceType[];
  gameOver: boolean;
  /** Rows of garbage currently queued against this player. */
  incomingGarbage: number;
}

export interface MatchSnapshot {
  tick: number;
  /** Server-side tick length (ms), for client prediction parity. */
  tickMs: number;
  startAt: number;
  players: PlayerPublicState[];
  /** Recipient-only reconciliation data. */
  self: {
    lastInputSeq: number;
    state: GameState;
  };
}

export type MatchEndReason = 'topOut' | 'draw' | 'forfeit';

export interface MatchPlayerStats {
  id: string;
  score: number;
  lines: number;
  level: number;
}

export interface MatchEndInfo {
  /** null = draw. */
  winnerId: string | null;
  reason: MatchEndReason;
  stats: MatchPlayerStats[];
}

export type Ok<T> = { ok: true } & T;
export type Err = { ok: false; error: MpError };
export type Result<T> = Ok<T> | Err;

export function ok<T>(value: T): Ok<T> {
  return { ok: true, ...value };
}

export function err(code: MpErrorCode, message: string): Err {
  return { ok: false, error: { code, message } };
}

/** Client → server events (all state changes are acknowledgements). */
export interface ClientToServerEvents {
  'mp:create': (ack: (result: Result<SessionInfo>) => void) => void;
  'mp:join': (payload: { code: string }, ack: (result: Result<SessionInfo>) => void) => void;
  'mp:resume': (
    payload: { code: string; playerId: string; token: string },
    ack: (result: Result<SessionInfo>) => void,
  ) => void;
  'mp:leave': (ack: (result: Result<Record<string, never>>) => void) => void;
  'mp:ready': (
    payload: { ready: boolean },
    ack: (result: Result<Record<string, never>>) => void,
  ) => void;
  /** Fire-and-forget gameplay input with a strictly increasing per-player sequence. */
  'mp:input': (payload: { seq: number; action: GameAction }) => void;
  /** Own soft drop speed; the server simulates it, so it must know it. */
  'mp:handling': (payload: { softDropFactor: number }) => void;
  'mp:rematch': (ack: (result: Result<Record<string, never>>) => void) => void;
}

/** Server → client events. `mp:roomClosed` fires when the room expires or empties. */
export interface ServerToClientEvents {
  'mp:room': (room: RoomSnapshot) => void;
  'mp:roomClosed': () => void;
  'mp:matchStart': (info: MatchStartInfo) => void;
  'mp:matchSnapshot': (snapshot: MatchSnapshot) => void;
  'mp:matchEnd': (result: MatchEndInfo) => void;
  'mp:error': (error: MpError) => void;
}
