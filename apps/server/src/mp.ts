import type { Server as HttpServer } from 'node:http';

import {
  err,
  ok,
  type ClientToServerEvents,
  type MatchStartInfo,
  type Result,
  type ServerToClientEvents,
  type SessionInfo,
} from '@tetris/protocol';
import { Server as SocketServer, type DefaultEventsMap, type Socket } from 'socket.io';

import { Match, MATCH_TICK_MS, SNAPSHOT_EVERY_TICKS } from './match.js';
import { RoomManager, type Room, type RoomPlayer } from './rooms.js';

export interface SocketData {
  code?: string;
  playerId?: string;
}

type MpServer = SocketServer<
  ClientToServerEvents,
  ServerToClientEvents,
  DefaultEventsMap,
  SocketData
>;
type MpSocket = Socket<ClientToServerEvents, ServerToClientEvents, DefaultEventsMap, SocketData>;

/**
 * Socket.IO transport adapter. Membership rules live in RoomManager and match
 * simulation in Match; this file maps sockets ↔ seats and owns timers.
 */
export function attachMultiplayer(httpServer: HttpServer): {
  io: MpServer;
  rooms: RoomManager;
  matches: Map<string, Match>;
  sweep: () => void;
  disposeAll: () => void;
} {
  /** Countdown before simulation begins (overridable for tests). */
  const countdownMs = Number(process.env['MATCH_COUNTDOWN_MS'] ?? 3000);
  const io: MpServer = new SocketServer(httpServer, { cors: { origin: true } });
  // Seat-hold window; env override lets tests exercise grace expiry quickly.
  const graceEnv = process.env['RECONNECT_GRACE_MS'];
  const rooms = new RoomManager(
    undefined,
    graceEnv !== undefined ? { graceMs: Number(graceEnv) } : {},
  );
  const matches = new Map<string, Match>();
  const matchInfos = new Map<string, MatchStartInfo>();
  const matchIntervals = new Map<string, NodeJS.Timeout>();
  const countdownTimers = new Map<string, NodeJS.Timeout>();
  const rematchVotes = new Map<string, Set<string>>();

  const roomChannel = (code: string): string => `room:${code}`;

  function sessionInfo(room: Room, player: RoomPlayer): SessionInfo {
    return {
      code: room.code,
      playerId: player.id,
      token: player.token,
      room: rooms.snapshot(room),
    };
  }

  function broadcast(room: Room): void {
    io.to(roomChannel(room.code)).emit('mp:room', rooms.snapshot(room));
  }

  function detachSocket(socket: MpSocket): void {
    delete socket.data.code;
    delete socket.data.playerId;
  }

  function bindSocket(
    socket: MpSocket,
    code: string,
    playerId: string,
    replacedSocketId: string | null,
  ): void {
    socket.data.code = code;
    socket.data.playerId = playerId;
    void socket.join(roomChannel(code));
    if (replacedSocketId !== null) {
      const stale = io.sockets.sockets.get(replacedSocketId);
      if (stale !== undefined) {
        stale.emit('mp:error', {
          code: 'INVALID_SESSION',
          message: 'This session was resumed from another connection.',
        });
        stale.disconnect(true);
      }
    }
  }

  function currentSeat(socket: MpSocket): { room: Room; player: RoomPlayer } | null {
    const code = socket.data.code;
    const playerId = socket.data.playerId;
    if (code === undefined || playerId === undefined) return null;
    const room = rooms.get(code);
    if (room === undefined) return null;
    const player = room.players.find((p) => p.id === playerId);
    if (player === undefined || player.socketId !== socket.id) return null;
    return { room, player };
  }

  /** Creating/joining/resuming while already seated leaves the previous room first. */
  function leaveCurrent(socket: MpSocket): void {
    const seat = currentSeat(socket);
    if (seat !== null) {
      const result = rooms.leave(seat.room.code, seat.player.id);
      void socket.leave(roomChannel(seat.room.code));
      if (result.room !== null) broadcast(result.room);
      if (result.room === null) disposeMatch(seat.room.code);
    }
    detachSocket(socket);
  }

  function disposeMatch(code: string): void {
    const interval = matchIntervals.get(code);
    if (interval !== undefined) clearInterval(interval);
    const countdown = countdownTimers.get(code);
    if (countdown !== undefined) clearTimeout(countdown);
    matchIntervals.delete(code);
    countdownTimers.delete(code);
    matches.delete(code);
    matchInfos.delete(code);
    rematchVotes.delete(code);
  }

  function broadcastSnapshots(match: Match): void {
    const room = rooms.get(match.roomCode);
    if (room === undefined) return;
    for (const player of room.players) {
      if (player.socketId === null) continue;
      io.to(player.socketId).emit('mp:matchSnapshot', match.snapshotFor(player.id));
    }
  }

  function finishMatch(match: Match): void {
    if (match.result === null) return;
    const code = match.roomCode;
    const interval = matchIntervals.get(code);
    if (interval !== undefined) clearInterval(interval);
    matchIntervals.delete(code);
    const countdown = countdownTimers.get(code);
    if (countdown !== undefined) clearTimeout(countdown);
    countdownTimers.delete(code);

    io.to(roomChannel(code)).emit('mp:matchEnd', match.result);
    const room = rooms.get(code);
    if (room !== undefined) {
      rooms.endMatch(code);
      broadcast(room);
    }
  }

  function startMatch(room: Room): void {
    disposeMatch(room.code);
    const seed = room.seed ?? 0;
    const match = new Match({
      roomCode: room.code,
      playerIds: [room.players[0]!.id, room.players[1]!.id],
      seed,
    });
    matches.set(room.code, match);
    const info: MatchStartInfo = {
      seed,
      startAt: Date.now() + countdownMs,
      countdownMs: countdownMs,
    };
    matchInfos.set(room.code, info);
    io.to(roomChannel(room.code)).emit('mp:matchStart', info);

    const countdown = setTimeout(() => {
      countdownTimers.delete(room.code);
      if (!matches.has(room.code)) return;
      match.start();
      const interval = setInterval(() => {
        match.tick();
        if (match.tickCount % SNAPSHOT_EVERY_TICKS === 0) broadcastSnapshots(match);
        if (match.ended) finishMatch(match);
      }, MATCH_TICK_MS);
      matchIntervals.set(room.code, interval);
    }, countdownMs);
    countdownTimers.set(room.code, countdown);
  }

  io.on('connection', (socket: MpSocket) => {
    socket.on('mp:create', (ack) => {
      leaveCurrent(socket);
      const result = rooms.createRoom(socket.id);
      if (!result.ok) {
        ack(result);
        return;
      }
      bindSocket(socket, result.seat.room.code, result.seat.player.id, null);
      ack(ok(sessionInfo(result.seat.room, result.seat.player)));
      broadcast(result.seat.room);
    });

    socket.on('mp:join', (payload, ack) => {
      leaveCurrent(socket);
      const result = rooms.joinRoom(payload.code, socket.id);
      if (!result.ok) {
        ack(result);
        return;
      }
      bindSocket(socket, result.seat.room.code, result.seat.player.id, null);
      ack(ok(sessionInfo(result.seat.room, result.seat.player)));
      broadcast(result.seat.room);
    });

    socket.on('mp:resume', (payload, ack) => {
      leaveCurrent(socket);
      const result = rooms.resume(payload.code, payload.playerId, payload.token, socket.id);
      if (!result.ok) {
        ack(result);
        return;
      }
      const { room, player } = result.seat;
      bindSocket(socket, room.code, player.id, result.seat.replacedSocketId);
      ack(ok(sessionInfo(room, player)));
      broadcast(room);

      // Mid-match resume: replay the start info and the current snapshot.
      const match = matches.get(room.code);
      const info = matchInfos.get(room.code);
      if (match !== undefined && info !== undefined) {
        socket.emit('mp:matchStart', info);
        // Snapshots mean "simulation is live": only replay one once the match
        // actually started, so a resume during countdown waits for the start.
        if (match.started) socket.emit('mp:matchSnapshot', match.snapshotFor(player.id));
        if (match.result !== null) socket.emit('mp:matchEnd', match.result);
      }
    });

    socket.on('mp:leave', (ack) => {
      const seat = currentSeat(socket);
      if (seat === null) {
        ack(err('NOT_IN_ROOM', 'You are not in a room.'));
        return;
      }
      const { room, player } = seat;
      const match = matches.get(room.code);
      if (match !== undefined && !match.ended) {
        // Leaving mid-match forfeits to the opponent.
        match.forfeit(player.id);
        if (match.ended) finishMatch(match);
      }
      const result = rooms.leave(room.code, player.id);
      void socket.leave(roomChannel(room.code));
      detachSocket(socket);
      if (result.room !== null) broadcast(result.room);
      else disposeMatch(room.code);
      ack(ok({}) as Result<Record<string, never>>);
    });

    socket.on('mp:ready', (payload, ack) => {
      const seat = currentSeat(socket);
      if (seat === null) {
        ack(err('NOT_IN_ROOM', 'You are not in a room.'));
        return;
      }
      if (typeof payload.ready !== 'boolean') {
        ack(err('BAD_REQUEST', 'ready must be a boolean.'));
        return;
      }
      const result = rooms.setReady(seat.room.code, seat.player.id, payload.ready);
      if (!result.ok) {
        ack(result);
        return;
      }
      broadcast(result.room);
      if (result.started) startMatch(result.room);
      ack(ok({}) as Result<Record<string, never>>);
    });

    socket.on('mp:input', (payload) => {
      const seat = currentSeat(socket);
      if (seat === null) return;
      const match = matches.get(seat.room.code);
      if (match === undefined) return;
      match.applyInput(seat.player.id, payload?.seq, payload?.action);
      if (match.ended) finishMatch(match);
    });

    socket.on('mp:handling', (payload) => {
      const seat = currentSeat(socket);
      if (seat === null) return;
      matches.get(seat.room.code)?.setSoftDrop(seat.player.id, payload?.softDropFactor);
    });

    socket.on('mp:rematch', (ack) => {
      const seat = currentSeat(socket);
      if (seat === null) {
        ack(err('NOT_IN_ROOM', 'You are not in a room.'));
        return;
      }
      if (seat.room.phase !== 'matchEnd') {
        ack(err('BAD_REQUEST', 'Rematch is only available after a match.'));
        return;
      }
      let votes = rematchVotes.get(seat.room.code);
      if (votes === undefined) {
        votes = new Set();
        rematchVotes.set(seat.room.code, votes);
      }
      votes.add(seat.player.id);
      ack(ok({}) as Result<Record<string, never>>);
      const required = seat.room.players.length;
      if (votes.size >= required && required === 2) {
        const seed = rooms.beginRematch(seat.room.code);
        if (seed !== null) {
          rematchVotes.delete(seat.room.code);
          broadcast(seat.room);
          startMatch(seat.room);
        }
      }
    });

    socket.on('disconnect', () => {
      const result = rooms.disconnect(socket.id);
      if (result !== null) broadcast(result.room);
    });
  });

  const sweep = (): void => {
    const result = rooms.sweep();
    for (const forfeit of result.forfeitedSeats) {
      const match = matches.get(forfeit.code);
      if (match !== undefined && !match.ended) {
        match.forfeit(forfeit.playerId);
        if (match.ended) finishMatch(match);
      }
    }
    for (const code of result.changedRooms) {
      const room = rooms.get(code);
      if (room !== undefined) broadcast(room);
      else disposeMatch(code);
    }
    for (const code of result.closedRooms) {
      io.to(roomChannel(code)).emit('mp:roomClosed');
      disposeMatch(code);
    }
  };

  const disposeAll = (): void => {
    for (const code of [...matches.keys()]) disposeMatch(code);
  };

  return { io, rooms, matches, sweep, disposeAll };
}
