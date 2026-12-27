import type {
  ClientToServerEvents,
  GameAction,
  MatchEndInfo,
  MatchSnapshot,
  MatchStartInfo,
  MpError,
  Result,
  RoomSnapshot,
  ServerToClientEvents,
  SessionInfo,
} from '@tetris/protocol';
import { io, type Socket } from 'socket.io-client';

import { SERVER_URL } from './wake.js';

const SESSION_KEY = 'tetris.mp.session.v1';

export interface StoredSession {
  code: string;
  playerId: string;
  token: string;
}

function defaultStorage(): Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null {
  try {
    return globalThis.sessionStorage;
  } catch {
    return null;
  }
}

function readSession(storage = defaultStorage()): StoredSession | null {
  if (storage === null) return null;
  try {
    const raw = storage.getItem(SESSION_KEY);
    if (raw === null) return null;
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null) return null;
    const s = parsed as Record<string, unknown>;
    if (
      typeof s['code'] !== 'string' ||
      typeof s['playerId'] !== 'string' ||
      typeof s['token'] !== 'string'
    ) {
      return null;
    }
    return { code: s['code'], playerId: s['playerId'], token: s['token'] };
  } catch {
    return null;
  }
}

function writeSession(session: StoredSession | null, storage = defaultStorage()): void {
  if (storage === null) return;
  try {
    if (session === null) storage.removeItem(SESSION_KEY);
    else storage.setItem(SESSION_KEY, JSON.stringify(session));
  } catch {
    // Best-effort: losing the stored token only costs a rejoin.
  }
}

type Ack<TPayload extends object> = (result: Result<TPayload>) => void;

/**
 * Transport wrapper for the Socket.IO multiplayer protocol. UI components talk
 * to this class only; all room rules remain server-side. The session (room code
 * + reconnect token) is kept in sessionStorage so a reload can resume the seat.
 */
export class MultiplayerClient {
  #socket: Socket<ServerToClientEvents, ClientToServerEvents> | null = null;
  #room: RoomSnapshot | null = null;

  readonly #onRoom: (room: RoomSnapshot | null) => void;
  readonly #onMatchStart: (info: MatchStartInfo) => void;
  readonly #onMatchSnapshot: (snapshot: MatchSnapshot) => void;
  readonly #onMatchEnd: (result: MatchEndInfo) => void;
  readonly #onReconnected?: (room: RoomSnapshot) => void;

  constructor(options: {
    onRoom: (room: RoomSnapshot | null) => void;
    onMatchStart: (info: MatchStartInfo) => void;
    onMatchSnapshot: (snapshot: MatchSnapshot) => void;
    onMatchEnd: (result: MatchEndInfo) => void;
    /** Called after a temporary socket interruption was auto-resumed. */
    onReconnected?: (room: RoomSnapshot) => void;
  }) {
    this.#onRoom = options.onRoom;
    this.#onMatchStart = options.onMatchStart;
    this.#onMatchSnapshot = options.onMatchSnapshot;
    this.#onMatchEnd = options.onMatchEnd;
    this.#onReconnected = options.onReconnected;
  }

  connect(): Promise<void> {
    if (this.#socket?.connected === true) return Promise.resolve();
    // An empty URL means same origin.
    const socket: Socket<ServerToClientEvents, ClientToServerEvents> = io(SERVER_URL || undefined, {
      transports: ['websocket', 'polling'],
      reconnectionAttempts: 30,
    });
    this.#socket = socket;
    socket.on('mp:room', (room) => {
      this.#room = room;
      this.#onRoom(room);
    });
    socket.on('mp:roomClosed', () => {
      this.#room = null;
      writeSession(null);
      this.#onRoom(null);
    });
    socket.on('mp:matchStart', (info) => this.#onMatchStart(info));
    socket.on('mp:matchSnapshot', (snapshot) => this.#onMatchSnapshot(snapshot));
    socket.on('mp:matchEnd', (result) => this.#onMatchEnd(result));
    socket.on('mp:error', (error: MpError) => {
      if (error.code === 'INVALID_SESSION') {
        writeSession(null);
        this.#onRoom(null);
      }
    });

    // Reconnecting after a transport drop yields a brand new socket id, so
    // the seat must be re-claimed with the stored token before play continues.
    let connectCount = 0;
    socket.on('connect', () => {
      connectCount += 1;
      if (connectCount > 1) void this.#resumeAfterReconnect(socket);
    });

    return new Promise((resolve, reject) => {
      socket.once('connect', () => resolve());
      socket.once('connect_error', (error) => reject(error));
    });
  }

  async #resumeAfterReconnect(
    socket: Socket<ServerToClientEvents, ClientToServerEvents>,
  ): Promise<void> {
    for (let attempt = 0; attempt < 5; attempt += 1) {
      if (this.#socket !== socket || !socket.connected) return;
      const saved = readSession();
      if (saved === null) return;
      const result = await this.#request<SessionInfo>('mp:resume', saved);
      if (result.ok) {
        this.#room = result.room;
        this.#onRoom(result.room);
        this.#onReconnected?.(result.room);
        return;
      }
      if (
        result.error.code === 'ROOM_NOT_FOUND' ||
        result.error.code === 'INVALID_SESSION' ||
        result.error.code === 'ROOM_STARTED'
      ) {
        writeSession(null);
        this.#room = null;
        this.#onRoom(null);
        return;
      }
      // Transient failure (e.g. ack timed out): retry shortly while connected.
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
  }

  async createRoom(): Promise<Result<SessionInfo>> {
    return this.#withSession('mp:create');
  }

  async joinRoom(code: string): Promise<Result<SessionInfo>> {
    return this.#withSession('mp:join', { code });
  }

  /** Resume the stored seat after a reload; resolves null when nothing usable is stored. */
  async resumeIfSaved(): Promise<Result<SessionInfo> | null> {
    const saved = readSession();
    if (saved === null) return null;
    const result = await this.#request<SessionInfo>('mp:resume', saved);
    if (!result.ok) writeSession(null);
    return result;
  }

  async leaveRoom(): Promise<void> {
    await this.#request('mp:leave');
    writeSession(null);
    this.#room = null;
  }

  async setReady(ready: boolean): Promise<Result<Record<string, never>>> {
    return this.#request('mp:ready', { ready });
  }

  /** Fire-and-forget gameplay input; the server validates sequencing. */
  sendInput(seq: number, action: GameAction): void {
    const socket = this.#socket;
    if (socket === null || !socket.connected) return;
    socket.emit('mp:input', { seq, action });
  }

  sendHandling(softDropFactor: number): void {
    if (this.#socket?.connected === true) this.#socket.emit('mp:handling', { softDropFactor });
  }

  async requestRematch(): Promise<Result<Record<string, never>>> {
    return this.#request('mp:rematch');
  }

  get room(): RoomSnapshot | null {
    return this.#room;
  }

  get savedSession(): StoredSession | null {
    return readSession();
  }

  disconnect(): void {
    this.#socket?.disconnect();
    this.#socket = null;
  }

  async #withSession(
    event: 'mp:create' | 'mp:join',
    payload?: { code: string },
  ): Promise<Result<SessionInfo>> {
    // Never reuse a stale token for a new room: starting fresh invalidates it.
    writeSession(null);
    let result: Result<SessionInfo>;
    if (event === 'mp:create') {
      result = await this.#request('mp:create');
    } else {
      result = await this.#request('mp:join', { code: payload?.code ?? '' });
    }
    if (result.ok) {
      writeSession({ code: result.code, playerId: result.playerId, token: result.token });
      this.#room = result.room;
      this.#onRoom(result.room);
    }
    return result;
  }

  #request<TPayload extends object>(event: string, ...args: unknown[]): Promise<Result<TPayload>> {
    const socket = this.#socket;
    if (socket === null || !socket.connected) {
      return Promise.resolve({
        ok: false,
        error: { code: 'BAD_REQUEST', message: 'Not connected to the server.' },
      } as Result<TPayload>);
    }
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        resolve({
          ok: false,
          error: { code: 'BAD_REQUEST', message: 'Server did not respond.' },
        } as Result<TPayload>);
      }, 8000);
      const ack: Ack<TPayload> = (result) => {
        clearTimeout(timer);
        resolve(result);
      };
      (socket.emit as (event: string, ...args: unknown[]) => void)(event, ...args, ack);
    });
  }
}
