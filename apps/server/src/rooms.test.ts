import { describe, expect, it } from 'vitest';

import { RECONNECT_GRACE_MS, ROOM_IDLE_TTL_MS } from '@tetris/protocol';

import { RoomManager, type Clock } from './rooms.js';

function fakeClock(start = 1_000_000): Clock & { advance: (ms: number) => void } {
  let time = start;
  return {
    now: () => time,
    advance: (ms: number) => {
      time += ms;
    },
  };
}

function setup() {
  const clock = fakeClock();
  const rooms = new RoomManager(clock);
  const host = rooms.createRoom('socket-a');
  if (!host.ok) throw new Error('create failed');
  return { clock, rooms, host: host.seat };
}

describe('RoomManager lifecycle', () => {
  it('creates a 6-char room with the creator as connected host', () => {
    const { rooms, host } = setup();
    expect(host.room.code).toMatch(/^[0-9A-HJKMNP-TV-Z]{6}$/);
    const snap = rooms.snapshot(host.room);
    expect(snap.phase).toBe('lobby');
    expect(snap.players).toEqual([
      { id: host.player.id, host: true, ready: false, connected: true },
    ]);
  });

  it('joins by code case-insensitively and trims whitespace', () => {
    const { rooms, host } = setup();
    const join = rooms.joinRoom(`  ${host.room.code.toLowerCase()} `, 'socket-b');
    expect(join.ok).toBe(true);
    if (!join.ok) return;
    const snap = rooms.snapshot(join.seat.room);
    expect(snap.players.map((p) => p.host)).toEqual([true, false]);
    expect(snap.players.every((p) => p.connected)).toBe(true);
  });

  it('enforces capacity 2', () => {
    const { rooms, host } = setup();
    rooms.joinRoom(host.room.code, 'socket-b');
    const third = rooms.joinRoom(host.room.code, 'socket-c');
    expect(third.ok).toBe(false);
    if (!third.ok) expect(third.error.code).toBe('ROOM_FULL');
  });

  it('rejects unknown and malformed codes', () => {
    const { rooms } = setup();
    const missing = rooms.joinRoom('ABC123', 'socket-b');
    expect(missing.ok).toBe(false);
    if (!missing.ok) expect(missing.error.code).toBe('ROOM_NOT_FOUND');

    for (const bad of ['', 'ABC', 'ABCDEFG', 'ABC 12', 'ABCI12']) {
      const result = rooms.joinRoom(bad, 'socket-b');
      expect(result.ok, `code ${JSON.stringify(bad)}`).toBe(false);
      if (!result.ok) expect(result.error.code).toBe('BAD_REQUEST');
    }
  });

  it('starts only when both seats are filled, connected, and ready', () => {
    const { rooms, host } = setup();
    const join = rooms.joinRoom(host.room.code, 'socket-b');
    if (!join.ok) throw new Error('join failed');
    const joiner = join.seat;

    const oneReady = rooms.setReady(host.room.code, host.player.id, true);
    expect(oneReady.ok && oneReady.started).toBe(false);

    // Disconnected seats cannot start: simulate host dropping before joiner readies.
    rooms.disconnect('socket-a');
    const resumed = rooms.resume(host.room.code, host.player.id, host.player.token, 'socket-a2');
    expect(resumed.ok).toBe(true);
    if (!resumed.ok) return;
    expect(resumed.seat.replacedSocketId).toBeNull();

    const joinerReady = rooms.setReady(host.room.code, joiner.player.id, true);
    expect(joinerReady.ok && joinerReady.started).toBe(false); // host not ready (reset on disconnect)

    const start = rooms.setReady(host.room.code, host.player.id, true);
    expect(start.ok && start.started).toBe(true);
    if (start.ok) {
      expect(start.room.phase).toBe('playing');
      expect(typeof start.room.seed).toBe('number');
    }
  });

  it('rejects joins and ready changes after the match started', () => {
    const { rooms, host, clock } = setup();
    const join = rooms.joinRoom(host.room.code, 'socket-b');
    if (!join.ok) throw new Error('join failed');
    rooms.setReady(host.room.code, host.player.id, true);
    rooms.setReady(host.room.code, join.seat.player.id, true);
    clock.advance(10);

    const late = rooms.joinRoom(host.room.code, 'socket-c');
    expect(late.ok).toBe(false);
    if (!late.ok) expect(late.error.code).toBe('ROOM_STARTED');

    const ready = rooms.setReady(host.room.code, host.player.id, false);
    expect(ready.ok).toBe(false);
    if (!ready.ok) expect(ready.error.code).toBe('ROOM_STARTED');
  });

  it('unready resets start eligibility', () => {
    const { rooms } = setup();
    const fresh = rooms.createRoom('socket-x');
    if (!fresh.ok) throw new Error('create failed');
    const joiner = rooms.joinRoom(fresh.seat.room.code, 'socket-y');
    if (!joiner.ok) throw new Error('join failed');
    rooms.setReady(fresh.seat.room.code, joiner.seat.player.id, true);
    rooms.setReady(fresh.seat.room.code, joiner.seat.player.id, false);
    const result = rooms.setReady(fresh.seat.room.code, fresh.seat.player.id, true);
    expect(result.ok && result.started).toBe(false);
    expect(rooms.get(fresh.seat.room.code)?.phase).toBe('lobby');
  });

  it('explicit leave frees the seat; last player leaving closes the room', () => {
    const { rooms, host } = setup();
    const join = rooms.joinRoom(host.room.code, 'socket-b');
    if (!join.ok) throw new Error('join failed');
    rooms.leave(host.room.code, host.player.id);
    const snap = rooms.snapshot(join.seat.room);
    expect(snap.players).toHaveLength(1);
    expect(snap.players[0]!.host).toBe(true); // host migration
    rooms.leave(host.room.code, join.seat.player.id);
    expect(rooms.get(host.room.code)).toBeUndefined();
    expect(rooms.roomCount).toBe(0);
  });

  it('holds a disconnected seat for the grace window, then forfeits it', () => {
    const { rooms, host, clock } = setup();
    const join = rooms.joinRoom(host.room.code, 'socket-b');
    if (!join.ok) throw new Error('join failed');
    rooms.disconnect('socket-b');

    let snap = rooms.snapshot(host.room);
    expect(snap.players[1]).toMatchObject({ connected: false, ready: false });

    clock.advance(RECONNECT_GRACE_MS);
    rooms.sweep();
    expect(rooms.get(host.room.code)?.players).toHaveLength(2); // boundary: still held

    clock.advance(1);
    const sweep = rooms.sweep();
    expect(sweep.forfeitedSeats).toContainEqual({
      code: host.room.code,
      playerId: join.seat.player.id,
    });
    snap = rooms.snapshot(host.room);
    expect(snap.players).toHaveLength(1);
  });

  it('resumes within the window and rejects expired or forged sessions', () => {
    const { rooms, host, clock } = setup();
    rooms.disconnect('socket-a');

    const forged = rooms.resume(host.room.code, host.player.id, 'wrong-token', 'socket-a2');
    expect(forged.ok).toBe(false);
    if (!forged.ok) expect(forged.error.code).toBe('INVALID_SESSION');

    clock.advance(RECONNECT_GRACE_MS - 1);
    const resumed = rooms.resume(host.room.code, host.player.id, host.player.token, 'socket-a2');
    expect(resumed.ok).toBe(true);

    // Duplicate live socket is reported for the adapter to disconnect.
    const duplicate = rooms.resume(host.room.code, host.player.id, host.player.token, 'socket-a3');
    expect(duplicate.ok).toBe(true);
    if (duplicate.ok) expect(duplicate.seat.replacedSocketId).toBe('socket-a2');

    clock.advance(RECONNECT_GRACE_MS * 2);
    rooms.disconnect('socket-a3');
    clock.advance(RECONNECT_GRACE_MS + 1);
    const expired = rooms.resume(host.room.code, host.player.id, host.player.token, 'socket-a4');
    expect(expired.ok).toBe(false);
    if (!expired.ok) expect(expired.error.code).toBe('INVALID_SESSION');
  });

  it('expires idle rooms and closes empty rooms', () => {
    const { rooms, host, clock } = setup();
    clock.advance(ROOM_IDLE_TTL_MS);
    expect(rooms.sweep().closedRooms).not.toContain(host.room.code); // boundary
    clock.advance(1);
    expect(rooms.sweep().closedRooms).toContain(host.room.code);
    expect(rooms.roomCount).toBe(0);
  });

  it('activity postpones idle expiry', () => {
    const { rooms, host, clock } = setup();
    clock.advance(ROOM_IDLE_TTL_MS - 1000);
    rooms.setReady(host.room.code, host.player.id, true);
    clock.advance(2000);
    expect(rooms.sweep().closedRooms).not.toContain(host.room.code);
  });

  it('never generates duplicate codes across many creations', () => {
    const { rooms } = setup();
    const codes = new Set<string>();
    for (let i = 0; i < 200; i += 1) {
      const created = rooms.createRoom(`socket-${i}`);
      if (!created.ok) throw new Error('create failed');
      codes.add(created.seat.room.code);
    }
    expect(codes.size).toBe(200);
  });
});
