import type { AddressInfo } from 'node:net';

import type {
  ClientToServerEvents,
  MatchStartInfo,
  Result,
  RoomSnapshot,
  ServerToClientEvents,
  SessionInfo,
} from '@tetris/protocol';
import { io as connect, type Socket } from 'socket.io-client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// Fast countdown so match-start tests stay quick; read inside attachMultiplayer.
process.env['MATCH_COUNTDOWN_MS'] = '100';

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

function nextMatchStart(socket: ClientSocket): Promise<MatchStartInfo> {
  return new Promise((resolve) => socket.once('mp:matchStart', resolve));
}

/** Resolve once the match simulation ticks (snapshots start flowing). */
function nextSnapshot(socket: ClientSocket): Promise<unknown> {
  return new Promise((resolve) => socket.once('mp:matchSnapshot', resolve));
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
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

describe('competitive match over real Socket.IO', () => {
  async function startMatchPair() {
    const a = await client();
    const b = await client();
    const sessionA = await createRoom(a);
    const join = await joinRoom(b, sessionA.code);
    if (!join.ok) throw new Error('join failed');
    const sessionB = join;
    const startA = nextMatchStart(a);
    const startB = nextMatchStart(b);
    await a.emitWithAck('mp:ready', { ready: true });
    await b.emitWithAck('mp:ready', { ready: true });
    const [infoA, infoB] = await Promise.all([startA, startB]);
    expect(infoA).toEqual(infoB);
    await Promise.all([nextSnapshot(a), nextSnapshot(b)]);
    const match = app.matches.get(sessionA.code);
    if (match === undefined) throw new Error('match missing');
    return { a, b, sessionA, sessionB, info: infoA, match };
  }

  function snapshotMatching(
    socket: ClientSocket,
    match: (snapshot: import('@tetris/protocol').MatchSnapshot) => boolean,
    timeoutMs = 3000,
  ): Promise<import('@tetris/protocol').MatchSnapshot> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        socket.off('mp:matchSnapshot', handler);
        reject(new Error('timed out waiting for matching snapshot'));
      }, timeoutMs);
      const handler = (snapshot: import('@tetris/protocol').MatchSnapshot): void => {
        if (!match(snapshot)) return;
        clearTimeout(timer);
        socket.off('mp:matchSnapshot', handler);
        resolve(snapshot);
      };
      socket.on('mp:matchSnapshot', handler);
    });
  }

  it('applies sequenced inputs and ignores duplicates and malformed payloads', async () => {
    const { a, sessionA, match } = await startMatchPair();
    const x0 = match.stateOf(sessionA.playerId)!.active!.x;
    a.emit('mp:input', { seq: 1, action: 'moveLeft' });
    await sleep(20);
    expect(match.stateOf(sessionA.playerId)!.active!.x).toBe(x0 - 1);

    a.emit('mp:input', { seq: 1, action: 'moveLeft' }); // duplicate
    a.emit('mp:input', { seq: 0, action: 'moveLeft' }); // invalid seq
    a.emit('mp:input', { seq: 2, action: 'nuke' as never }); // invalid action
    await sleep(40);
    expect(match.stateOf(sessionA.playerId)!.active!.x).toBe(x0 - 1);
  });

  it('computes garbage from real clears and streams it to the opponent', async () => {
    const { a, b, sessionB, match } = await startMatchPair();
    const bob = match.stateOf(sessionB.playerId)!;
    for (let y = bob.board.length - 4; y < bob.board.length; y += 1) {
      for (let x = 1; x < 10; x += 1) bob.board[y]![x] = 'J';
    }
    bob.active = { type: 'I', rotation: 1, x: -2, y: 8 };

    const aliceSaw = snapshotMatching(a, (snap) =>
      snap.players.some((p) => p.incomingGarbage === 4),
    );
    b.emit('mp:input', { seq: 1, action: 'hardDrop' });
    const snap = await aliceSaw;
    expect(snap.players.find((p) => p.incomingGarbage === 4)).toBeDefined();
  });

  it('ends the match on top-out, then allows a rematch with a new seed', async () => {
    const { a, b, sessionA, sessionB, info, match } = await startMatchPair();
    const bob = match.stateOf(sessionB.playerId)!;
    for (let x = 0; x < 10; x += 1) {
      bob.board[2]![x] = 'J';
      bob.board[3]![x] = 'J';
    }
    bob.active = { type: 'O', rotation: 0, x: 4, y: 0 };

    const endA = new Promise<import('@tetris/protocol').MatchEndInfo>((resolve) =>
      a.once('mp:matchEnd', resolve),
    );
    const endB = new Promise<import('@tetris/protocol').MatchEndInfo>((resolve) =>
      b.once('mp:matchEnd', resolve),
    );
    b.emit('mp:input', { seq: 1, action: 'hardDrop' });
    const [resultA, resultB] = await Promise.all([endA, endB]);
    expect(resultA).toEqual(resultB);
    expect(resultA.winnerId).toBe(sessionA.playerId);
    expect(resultA.reason).toBe('topOut');
    expect(app.rooms.get(sessionA.code)?.phase).toBe('matchEnd');

    const startA2 = nextMatchStart(a);
    const startB2 = nextMatchStart(b);
    await a.emitWithAck('mp:rematch');
    await b.emitWithAck('mp:rematch');
    const [info2] = await Promise.all([startA2, startB2]);
    expect(info2.seed).not.toBe(info.seed);
    expect(app.rooms.get(sessionA.code)?.phase).toBe('playing');
    await nextSnapshot(a);

    await a.emitWithAck('mp:leave');
    await b.emitWithAck('mp:leave');
  });

  it('forfeit on leave awards the opponent the win', async () => {
    const { a, b, sessionA, sessionB } = await startMatchPair();
    const endB = new Promise<import('@tetris/protocol').MatchEndInfo>((resolve) =>
      b.once('mp:matchEnd', resolve),
    );
    await a.emitWithAck('mp:leave');
    const result = await endB;
    expect(result.winnerId).toBe(sessionB.playerId);
    expect(result.reason).toBe('forfeit');
    void sessionA;
    await b.emitWithAck('mp:leave');
  });
});

describe('resume during countdown (protocol timing)', () => {
  it('replays matchStart without an early snapshot until the simulation starts', async () => {
    process.env['MATCH_COUNTDOWN_MS'] = '700';
    const local = createApp();
    await new Promise<void>((resolve) => local.httpServer.listen(0, resolve));
    const localUrl = `http://localhost:${(local.httpServer.address() as AddressInfo).port}`;
    const localClients: ClientSocket[] = [];
    const conn = (): Promise<ClientSocket> =>
      new Promise((resolve, reject) => {
        const socket = connect(localUrl, { transports: ['websocket'], forceNew: true });
        localClients.push(socket);
        socket.on('connect', () => resolve(socket));
        socket.on('connect_error', reject);
      });
    try {
      const a = await conn();
      const b = await conn();
      const created = await a.emitWithAck('mp:create');
      if (!created.ok) throw new Error('create failed');
      const joined = await b.emitWithAck('mp:join', { code: created.code });
      if (!joined.ok) throw new Error('join failed');
      const startA = new Promise<unknown>((resolve) => a.once('mp:matchStart', resolve));
      const startB = new Promise<unknown>((resolve) => b.once('mp:matchStart', resolve));
      await a.emitWithAck('mp:ready', { ready: true });
      await b.emitWithAck('mp:ready', { ready: true });
      await Promise.all([startA, startB]);

      // Inside the countdown: B drops; a fresh socket resumes with B's token.
      b.disconnect();
      const b2 = await conn();
      let earlySnapshot = false;
      b2.on('mp:matchSnapshot', () => {
        earlySnapshot = true;
      });
      const replayedStart = new Promise<unknown>((resolve) => b2.once('mp:matchStart', resolve));
      const resumed = await b2.emitWithAck('mp:resume', {
        code: joined.code,
        playerId: joined.playerId,
        token: joined.token,
      });
      expect(resumed.ok).toBe(true);
      await replayedStart;
      await sleep(120); // still well inside the 700ms countdown
      expect(earlySnapshot).toBe(false);

      // Once the simulation starts, the first snapshot arrives.
      const firstLive = await new Promise<{ tick: number }>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('no snapshot after start')), 3000);
        b2.once('mp:matchSnapshot', (snap: { tick: number }) => {
          clearTimeout(timer);
          resolve(snap);
        });
      });
      expect(firstLive.tick).toBeGreaterThan(0);
    } finally {
      for (const socket of localClients) socket.disconnect();
      await local.close();
      process.env['MATCH_COUNTDOWN_MS'] = '100';
    }
  });
});
