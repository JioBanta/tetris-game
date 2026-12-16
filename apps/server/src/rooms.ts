import { randomBytes, randomUUID } from 'node:crypto';

import {
  ROOM_CAPACITY,
  ROOM_CODE_ALPHABET,
  ROOM_CODE_LENGTH,
  ROOM_IDLE_TTL_MS,
  RECONNECT_GRACE_MS,
  type MpError,
  type PlayerSnapshot,
  type RoomPhase,
  type RoomSnapshot,
} from '@tetris/protocol';

/** Injected so expiry/reconnect rules are unit-testable without real time. */
export interface Clock {
  now(): number;
}

export const systemClock: Clock = { now: () => Date.now() };

export interface RoomPlayer {
  id: string;
  token: string;
  ready: boolean;
  /** Socket currently holding this seat, or null while within the grace window. */
  socketId: string | null;
  disconnectedAt: number | null;
}

export interface Room {
  code: string;
  phase: RoomPhase;
  createdAt: number;
  lastActivityAt: number;
  seed: number | null;
  players: RoomPlayer[];
}

export type Seat = { room: Room; player: RoomPlayer; replacedSocketId: string | null };
export type ManagerResult = { ok: true; seat: Seat } | { ok: false; error: MpError };

export type SweepResult = {
  closedRooms: string[];
  forfeitedSeats: { code: string; playerId: string }[];
  changedRooms: string[];
};

const ERRORS = {
  BAD_REQUEST: (m: string): MpError => ({ code: 'BAD_REQUEST', message: m }),
  ROOM_NOT_FOUND: (): MpError => ({
    code: 'ROOM_NOT_FOUND',
    message: 'Room not found. It may have expired.',
  }),
  ROOM_FULL: (): MpError => ({ code: 'ROOM_FULL', message: 'Room is full.' }),
  ROOM_STARTED: (): MpError => ({ code: 'ROOM_STARTED', message: 'Room already started.' }),
  INVALID_SESSION: (): MpError => ({
    code: 'INVALID_SESSION',
    message: 'Session expired or invalid. Please rejoin the room.',
  }),
  NOT_IN_ROOM: (): MpError => ({ code: 'NOT_IN_ROOM', message: 'You are not in that room.' }),
};

function normalizeCode(input: unknown): string | null {
  if (typeof input !== 'string') return null;
  const code = input.trim().toUpperCase();
  if (code.length !== ROOM_CODE_LENGTH) return null;
  for (const ch of code) {
    if (!ROOM_CODE_ALPHABET.includes(ch)) return null;
  }
  return code;
}

function randomCode(): string {
  let code = '';
  const bytes = randomBytes(ROOM_CODE_LENGTH);
  for (let i = 0; i < ROOM_CODE_LENGTH; i += 1) {
    code += ROOM_CODE_ALPHABET[(bytes[i]! + i * 13) % ROOM_CODE_ALPHABET.length];
  }
  return code;
}

/**
 * Pure room/lobby state machine (no socket.io imports). The adapter in mp.ts
 * maps sockets to seats; this class owns all membership and lifecycle rules.
 *
 * Lifecycle rules (docs/ARCHITECTURE.md §10):
 * - Host = first player in `players`; host migrates to the next player on leave/forfeit.
 * - A disconnected seat is held for RECONNECT_GRACE_MS, then forfeited by sweep().
 * - Rooms left with no players are closed immediately; idle rooms expire after
 *   ROOM_IDLE_TTL_MS (sweep).
 * - Joining/creating while already seated leaves the old room first (adapter).
 * - Ready→start requires both seats filled, both connected, both ready.
 */
export class RoomManager {
  readonly #clock: Clock;
  readonly #graceMs: number;
  readonly #rooms = new Map<string, Room>();

  constructor(clock: Clock = systemClock, options: { graceMs?: number } = {}) {
    this.#clock = clock;
    this.#graceMs = options.graceMs ?? RECONNECT_GRACE_MS;
  }

  get(code: string): Room | undefined {
    return this.#rooms.get(code.toUpperCase());
  }

  get roomCount(): number {
    return this.#rooms.size;
  }

  createRoom(socketId: string): ManagerResult {
    let code = randomCode();
    while (this.#rooms.has(code)) code = randomCode();
    const now = this.#clock.now();
    const room: Room = {
      code,
      phase: 'lobby',
      createdAt: now,
      lastActivityAt: now,
      seed: null,
      players: [],
    };
    this.#rooms.set(code, room);
    const player = this.#newPlayer(socketId);
    room.players.push(player);
    return { ok: true, seat: { room, player, replacedSocketId: null } };
  }

  joinRoom(rawCode: string, socketId: string): ManagerResult {
    const code = normalizeCode(rawCode);
    if (code === null)
      return { ok: false, error: ERRORS.BAD_REQUEST('Room code must be 6 characters.') };
    const room = this.#rooms.get(code);
    if (room === undefined) return { ok: false, error: ERRORS.ROOM_NOT_FOUND() };
    if (room.phase !== 'lobby') return { ok: false, error: ERRORS.ROOM_STARTED() };
    if (room.players.length >= ROOM_CAPACITY) return { ok: false, error: ERRORS.ROOM_FULL() };
    const player = this.#newPlayer(socketId);
    room.players.push(player);
    room.lastActivityAt = this.#clock.now();
    return { ok: true, seat: { room, player, replacedSocketId: null } };
  }

  /**
   * Re-attach a seat to a new socket. If the seat is still bound to an older
   * socket (duplicate connection), the caller must disconnect it (the
   * superseded socket id is returned as replacedSocketId).
   */
  resume(code: string, playerId: unknown, token: unknown, socketId: string): ManagerResult {
    if (typeof playerId !== 'string' || typeof token !== 'string') {
      return { ok: false, error: ERRORS.BAD_REQUEST('Missing session credentials.') };
    }
    const room = this.#rooms.get(code.toUpperCase());
    if (room === undefined) return { ok: false, error: ERRORS.ROOM_NOT_FOUND() };
    const player = room.players.find((p) => p.id === playerId && p.token === token);
    if (player === undefined) return { ok: false, error: ERRORS.INVALID_SESSION() };
    if (
      player.disconnectedAt !== null &&
      this.#clock.now() - player.disconnectedAt > this.#graceMs
    ) {
      return { ok: false, error: ERRORS.INVALID_SESSION() };
    }
    const replacedSocketId =
      player.socketId !== null && player.socketId !== socketId ? player.socketId : null;
    player.socketId = socketId;
    player.disconnectedAt = null;
    room.lastActivityAt = this.#clock.now();
    return { ok: true, seat: { room, player, replacedSocketId } };
  }

  /** Explicit leave: frees the seat immediately. Returns the room (null if closed). */
  leave(code: string, playerId: string): { room: Room | null } {
    const room = this.#rooms.get(code.toUpperCase());
    if (room === undefined) return { room: null };
    const index = room.players.findIndex((p) => p.id === playerId);
    if (index === -1) return { room };
    room.players.splice(index, 1);
    if (room.players.length === 0) {
      this.#rooms.delete(room.code);
      return { room: null };
    }
    room.lastActivityAt = this.#clock.now();
    return { room };
  }

  setReady(
    code: string,
    playerId: string,
    ready: boolean,
  ): { ok: true; room: Room; started: boolean } | { ok: false; error: MpError } {
    const room = this.#rooms.get(code.toUpperCase());
    if (room === undefined) return { ok: false, error: ERRORS.ROOM_NOT_FOUND() };
    const player = room.players.find((p) => p.id === playerId);
    if (player === undefined) return { ok: false, error: ERRORS.NOT_IN_ROOM() };
    if (room.phase !== 'lobby') return { ok: false, error: ERRORS.ROOM_STARTED() };
    player.ready = ready;
    room.lastActivityAt = this.#clock.now();
    let started = false;
    const everyoneReady =
      room.players.length === ROOM_CAPACITY &&
      room.players.every((p) => p.ready && p.socketId !== null);
    if (everyoneReady) {
      started = true;
      room.phase = 'playing';
      room.seed = randomBytes(4).readUInt32LE(0);
    }
    return { ok: true, room, started };
  }

  /** Match finished: the room stays open for a rematch or departure. */
  endMatch(code: string): void {
    const room = this.#rooms.get(code.toUpperCase());
    if (room === undefined) return;
    room.phase = 'matchEnd';
    room.lastActivityAt = this.#clock.now();
  }

  /** Both players voted for a rematch: start a fresh match with a new seed. */
  beginRematch(code: string): number | null {
    const room = this.#rooms.get(code.toUpperCase());
    if (room === undefined || room.phase !== 'matchEnd') return null;
    room.phase = 'playing';
    room.seed = randomBytes(4).readUInt32LE(0);
    room.lastActivityAt = this.#clock.now();
    for (const player of room.players) player.ready = false;
    return room.seed;
  }

  /** Socket dropped: hold the seat for the grace window and clear ready. */
  disconnect(socketId: string): { room: Room; player: RoomPlayer } | null {
    for (const room of this.#rooms.values()) {
      const player = room.players.find((p) => p.socketId === socketId);
      if (player !== undefined) {
        player.socketId = null;
        player.disconnectedAt = this.#clock.now();
        player.ready = false;
        room.lastActivityAt = this.#clock.now();
        return { room, player };
      }
    }
    return null;
  }

  /** Expire idle rooms and forfeit seats past the reconnect grace window. */
  sweep(): SweepResult {
    const now = this.#clock.now();
    const closedRooms: string[] = [];
    const forfeitedSeats: { code: string; playerId: string }[] = [];
    const changedRooms: string[] = [];

    for (const room of [...this.#rooms.values()]) {
      let changed = false;
      for (const player of [...room.players]) {
        if (player.disconnectedAt !== null && now - player.disconnectedAt > this.#graceMs) {
          room.players.splice(room.players.indexOf(player), 1);
          forfeitedSeats.push({ code: room.code, playerId: player.id });
          changed = true;
        }
      }
      if (room.players.length === 0 || now - room.lastActivityAt > ROOM_IDLE_TTL_MS) {
        this.#rooms.delete(room.code);
        closedRooms.push(room.code);
        continue;
      }
      if (changed) changedRooms.push(room.code);
    }

    return { closedRooms, forfeitedSeats, changedRooms };
  }

  snapshot(room: Room): RoomSnapshot {
    return {
      code: room.code,
      phase: room.phase,
      players: room.players.map((p, index): PlayerSnapshot => ({
        id: p.id,
        host: index === 0,
        ready: p.ready,
        connected: p.socketId !== null,
      })),
    };
  }

  #newPlayer(socketId: string): RoomPlayer {
    return {
      id: randomUUID(),
      token: randomBytes(24).toString('base64url'),
      ready: false,
      socketId,
      disconnectedAt: null,
    };
  }
}
