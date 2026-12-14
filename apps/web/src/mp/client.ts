import type {
  ClientToServerEvents,
  MpError,
  Result,
  RoomSnapshot,
  ServerToClientEvents,
  SessionInfo,
} from '@tetris/protocol';
import { io, type Socket } from 'socket.io-client';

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
  readonly #onMatchStart: (info: { seed: number; startedAt: number }) => void;

  constructor(options: {
    onRoom: (room: RoomSnapshot | null) => void;
    onMatchStart: (info: { seed: number; startedAt: number }) => void;
  }) {
    this.#onRoom = options.onRoom;
    this.#onMatchStart = options.onMatchStart;
  }

  connect(): Promise<void> {
    if (this.#socket?.connected === true) return Promise.resolve();
    const socket: Socket<ServerToClientEvents, ClientToServerEvents> = io({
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
    socket.on('mp:error', (error: MpError) => {
      if (error.code === 'INVALID_SESSION') {
        writeSession(null);
        this.#onRoom(null);
      }
    });

    return new Promise((resolve, reject) => {
      socket.once('connect', () => resolve());
      socket.once('connect_error', (error) => reject(error));
    });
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
      const ack: Ack<TPayload> = (result) => resolve(result);
      (socket.emit as (event: string, ...args: unknown[]) => void)(event, ...args, ack);
    });
  }
}
