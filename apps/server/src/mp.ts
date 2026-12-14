import type { Server as HttpServer } from 'node:http';

import {
  err,
  ok,
  type ClientToServerEvents,
  type Result,
  type ServerToClientEvents,
  type SessionInfo,
} from '@tetris/protocol';
import { Server as SocketServer, type DefaultEventsMap, type Socket } from 'socket.io';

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
 * Socket.IO transport adapter for the room manager. All membership rules live
 * in RoomManager (unit-tested); this file only maps sockets ↔ seats, broadcasts
 * snapshots, and enforces that every action references the caller's own seat.
 */
export function attachMultiplayer(httpServer: HttpServer): {
  io: MpServer;
  rooms: RoomManager;
  sweep: () => void;
} {
  const io: MpServer = new SocketServer(httpServer, { cors: { origin: true } });
  const rooms = new RoomManager();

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
    }
    detachSocket(socket);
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
      bindSocket(
        socket,
        result.seat.room.code,
        result.seat.player.id,
        result.seat.replacedSocketId,
      );
      ack(ok(sessionInfo(result.seat.room, result.seat.player)));
      broadcast(result.seat.room);
    });

    socket.on('mp:leave', (ack) => {
      const seat = currentSeat(socket);
      if (seat === null) {
        ack(err('NOT_IN_ROOM', 'You are not in a room.'));
        return;
      }
      const result = rooms.leave(seat.room.code, seat.player.id);
      void socket.leave(roomChannel(seat.room.code));
      detachSocket(socket);
      if (result.room !== null) broadcast(result.room);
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
      if (result.started) {
        io.to(roomChannel(result.room.code)).emit('mp:matchStart', {
          seed: result.room.seed ?? 0,
          startedAt: Date.now(),
        });
      }
      ack(ok({}) as Result<Record<string, never>>);
    });

    socket.on('disconnect', () => {
      const result = rooms.disconnect(socket.id);
      if (result !== null) broadcast(result.room);
    });
  });

  const sweep = (): void => {
    const result = rooms.sweep();
    for (const code of result.changedRooms) {
      const room = rooms.get(code);
      if (room !== undefined) broadcast(room);
    }
    for (const code of result.closedRooms) {
      io.to(roomChannel(code)).emit('mp:roomClosed');
    }
  };

  return { io, rooms, sweep };
}
