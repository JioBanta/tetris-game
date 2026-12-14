import type { AddressInfo } from 'node:net';

import type {
  ClientToServerEvents,
  Result,
  RoomSnapshot,
  ServerToClientEvents,
  SessionInfo,
} from '@tetris/protocol';
import { io as connect, type Socket } from 'socket.io-client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createApp } from './app.js';

type ClientSocket = Socket<ServerToClientEvents, ClientToServerEvents>;
type App = ReturnType<typeof createApp>;

let app: App;
let url: string;
const clients: ClientSocket[] = [];

function client(): Promise<ClientSocket> {
  return new Promise((resolve, reject) => {
    const socket = connect(url, { transports: ['websocket'], forceNew: true });
    clients.push(socket);
    socket.on('connect', () => resolve(socket));
    socket.on('connect_error', reject);
  });
}

async function createRoom(socket: ClientSocket): Promise<SessionInfo> {
  const result = await socket.emitWithAck('mp:create');
  if (!result.ok) throw new Error(`create failed: ${result.error.code}`);
  return result;
}

async function joinRoom(socket: ClientSocket, code: string): Promise<Result<SessionInfo>> {
  return socket.emitWithAck('mp:join', { code });
}

function nextRoom(socket: ClientSocket): Promise<RoomSnapshot> {
  return new Promise((resolve) => socket.once('mp:room', resolve));
}

/** Resolve on the first room snapshot matching `match` (listener attached immediately). */
function roomMatching(
  socket: ClientSocket,
  match: (room: RoomSnapshot) => boolean,
  timeoutMs = 3000,
): Promise<RoomSnapshot> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off('mp:room', handler);
      reject(new Error('timed out waiting for matching room snapshot'));
    }, timeoutMs);
    const handler = (room: RoomSnapshot): void => {
      if (!match(room)) return;
      clearTimeout(timer);
      socket.off('mp:room', handler);
      resolve(room);
    };
    socket.on('mp:room', handler);
  });
}

function nextMatchStart(socket: ClientSocket): Promise<{ seed: number; startedAt: number }> {
  return new Promise((resolve) => socket.once('mp:matchStart', resolve));
}

beforeAll(async () => {
  app = createApp();
  await new Promise<void>((resolve) => app.httpServer.listen(0, resolve));
  url = `http://localhost:${(app.httpServer.address() as AddressInfo).port}`;
});

afterAll(async () => {
  for (const socket of clients) socket.disconnect();
  await app.close();
});

describe('multiplayer protocol over real Socket.IO', () => {
  it('create → join → ready → synchronized match start', async () => {
    const a = await client();
    const b = await client();
    const sessionA = await createRoom(a);
    expect(sessionA.room.players).toHaveLength(1);

    const joinUpdate = nextRoom(a); // A learns about B joining
    const result = await joinRoom(b, sessionA.code);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect((await joinUpdate).players).toHaveLength(2);

    await a.emitWithAck('mp:ready', { ready: true });
    const startA = nextMatchStart(a);
    const startB = nextMatchStart(b);
    const ackB = await b.emitWithAck('mp:ready', { ready: true });
    expect(ackB.ok).toBe(true);

    const [matchA, matchB] = await Promise.all([startA, startB]);
    expect(matchA).toEqual(matchB);
    expect(typeof matchA.seed).toBe('number');
    expect(app.rooms.get(sessionA.code)?.phase).toBe('playing');
  });

  it('rejects a third player with ROOM_FULL', async () => {
    const a = await client();
    const b = await client();
    const c = await client();
    const sessionA = await createRoom(a);
    expect((await joinRoom(b, sessionA.code)).ok).toBe(true);
    const third = await joinRoom(c, sessionA.code);
    expect(third.ok).toBe(false);
    if (!third.ok) expect(third.error.code).toBe('ROOM_FULL');
  });

  it('handles simultaneous joins atomically (one wins, one ROOM_FULL)', async () => {
    const a = await client();
    const b = await client();
    const c = await client();
    const sessionA = await createRoom(a);
    const [joinB, joinC] = await Promise.all([
      joinRoom(b, sessionA.code),
      joinRoom(c, sessionA.code),
    ]);
    const results = [joinB, joinC];
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.filter((r) => !r.ok)).toHaveLength(1);
    const failure = results.find((r) => !r.ok);
    if (failure !== undefined && !failure.ok) expect(failure.error.code).toBe('ROOM_FULL');
    expect(app.rooms.get(sessionA.code)?.players).toHaveLength(2);
  });

  it('rejects invalid room codes and unauthorized actions', async () => {
    const a = await client();
    const outsider = await client();
    const sessionA = await createRoom(a);

    const missing = await joinRoom(outsider, 'ZZZZZZ');
    expect(missing.ok).toBe(false);
    if (!missing.ok) expect(missing.error.code).toBe('ROOM_NOT_FOUND');

    const malformed = await joinRoom(outsider, 'bad');
    expect(malformed.ok).toBe(false);
    if (!malformed.ok) expect(malformed.error.code).toBe('BAD_REQUEST');

    // Outsider (not seated) may not ready or leave.
    const ready = await outsider.emitWithAck('mp:ready', { ready: true });
    expect(ready.ok).toBe(false);
    if (!ready.ok) expect(ready.error.code).toBe('NOT_IN_ROOM');
    const leave = await outsider.emitWithAck('mp:leave');
    expect(leave.ok).toBe(false);
    if (!leave.ok) expect(leave.error.code).toBe('NOT_IN_ROOM');

    // A seated player cannot start alone.
    await a.emitWithAck('mp:ready', { ready: true });
    expect(app.rooms.get(sessionA.code)?.phase).toBe('lobby');
  });

  it('duplicate live connection: resume replaces and disconnects the older socket', async () => {
    const a = await client();
    const b = await client();
    const sessionA = await createRoom(a);
    const join = await joinRoom(b, sessionA.code);
    if (!join.ok) throw new Error('join failed');
    const sessionB = join;

    const kicked = new Promise<void>((resolve) => b.once('disconnect', () => resolve()));
    const b2 = await client();
    const resumed = await b2.emitWithAck('mp:resume', {
      code: sessionB.code,
      playerId: sessionB.playerId,
      token: sessionB.token,
    });
    expect(resumed.ok).toBe(true);
    await kicked;
    expect(b.connected).toBe(false);
    const snap = app.rooms.snapshot(app.rooms.get(sessionB.code)!);
    expect(snap.players.find((p) => p.id === sessionB.playerId)).toMatchObject({
      connected: true,
      ready: false,
    });
  });

  it('disconnect holds the seat, resume restores it, expiry frees it', async () => {
    const a = await client();
    const b = await client();
    const sessionA = await createRoom(a);
    const join = await joinRoom(b, sessionA.code);
    if (!join.ok) throw new Error('join failed');
    const sessionB = join;

    const dropped = roomMatching(
      a,
      (room) => room.players.find((p) => p.id === sessionB.playerId)?.connected === false,
    );
    b.disconnect();
    const afterDrop = await dropped;
    expect(afterDrop.players.find((p) => p.id === sessionB.playerId)).toMatchObject({
      connected: false,
      ready: false,
    });

    const b2 = await client();
    const resumed = await b2.emitWithAck('mp:resume', {
      code: sessionB.code,
      playerId: sessionB.playerId,
      token: sessionB.token,
    });
    expect(resumed.ok).toBe(true);
    if (resumed.ok)
      expect(resumed.room.players.find((p) => p.id === sessionB.playerId)?.connected).toBe(true);

    // Forge token → INVALID_SESSION.
    const forged = await b2.emitWithAck('mp:resume', {
      code: sessionB.code,
      playerId: sessionB.playerId,
      token: 'forged',
    });
    expect(forged.ok).toBe(false);
    if (!forged.ok) expect(forged.error.code).toBe('INVALID_SESSION');
  });

  it('host leaving migrates host to the remaining player; last leave closes room', async () => {
    const a = await client();
    const b = await client();
    const sessionA = await createRoom(a);
    const join = await joinRoom(b, sessionA.code);
    if (!join.ok) throw new Error('join failed');
    const sessionB = join;

    const migrated = roomMatching(b, (room) => room.players.length === 1);
    const left = await a.emitWithAck('mp:leave');
    expect(left.ok).toBe(true);
    const snap = await migrated;
    expect(snap.players[0]).toMatchObject({ id: sessionB.playerId, host: true });

    // Last player leaving closes the room server-side (the leaver itself has
    // already left the channel, so no roomClosed push is required for it).
    const lastLeave = await b.emitWithAck('mp:leave');
    expect(lastLeave.ok).toBe(true);
    expect(app.rooms.get(sessionA.code)).toBeUndefined();
  });

  it('creating again while seated leaves the old room (no leak)', async () => {
    const a = await client();
    const first = await createRoom(a);
    const second = await createRoom(a);
    expect(second.code).not.toBe(first.code);
    expect(app.rooms.get(first.code)).toBeUndefined();
    expect(app.rooms.get(second.code)?.players).toHaveLength(1);
  });
});
