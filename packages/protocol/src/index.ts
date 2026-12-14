/**
 * @tetris/protocol — wire contract shared by apps/web and apps/server.
 *
 * Defines event names, payloads, room limits, and error codes so client and
 * server cannot drift. Phase 4 covers rooms/lobby/ready/start signalling only;
 * in-match gameplay synchronization arrives in Phase 5.
 */
export const PROTOCOL_VERSION = 1;

/** Max players per private room (1v1). */
export const ROOM_CAPACITY = 2;
/** Room codes are Crockford-style base32 without ambiguous characters. */
export const ROOM_CODE_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
export const ROOM_CODE_LENGTH = 6;
/** A seat is held this long after its socket disconnects. */
export const RECONNECT_GRACE_MS = 30_000;
/** Idle rooms (no joins/leaves/ready changes) are reaped after this. */
export const ROOM_IDLE_TTL_MS = 15 * 60_000;

export type RoomPhase = 'lobby' | 'playing';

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
  startedAt: number;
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
}

/** Server → client events. `mp:roomClosed` fires when the room expires or empties. */
export interface ServerToClientEvents {
  'mp:room': (room: RoomSnapshot) => void;
  'mp:roomClosed': () => void;
  'mp:matchStart': (info: MatchStartInfo) => void;
  'mp:error': (error: MpError) => void;
}
