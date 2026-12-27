import { describe, expect, it } from 'vitest';

import { BOARD_COLS, BOARD_ROWS } from '@tetris/engine';
import type { GameState } from '@tetris/engine';

import { Match } from './match.js';

const BOTTOM = BOARD_ROWS - 1;

function makeMatch(seed = 99): Match {
  const match = new Match({ roomCode: 'TEST01', playerIds: ['alice', 'bob'], seed });
  match.start();
  return match;
}

function state(match: Match, id: string): GameState {
  const s = match.stateOf(id);
  if (s === null) throw new Error(`missing state for ${id}`);
  return s;
}

function fill(state: GameState, x: number, y: number, type: 'J' = 'J'): void {
  state.board[y]![x] = type;
}

/** Set up a horizontal 4-line well in column 0 and an I piece above it. */
function prepareTetris(state: GameState): void {
  state.board = state.board.map((row) => row.map(() => null));
  for (let y = BOTTOM - 3; y <= BOTTOM; y += 1) {
    for (let x = 1; x < BOARD_COLS; x += 1) fill(state, x, y);
  }
  state.active = { type: 'I', rotation: 1, x: -2, y: 8 };
}

/** Single-line clear setup (one gap in the bottom row). */
function prepareSingle(state: GameState): void {
  state.board = state.board.map((row) => row.map(() => null));
  for (let x = 1; x < BOARD_COLS; x += 1) fill(state, x, BOTTOM);
  state.active = { type: 'I', rotation: 1, x: -2, y: 8 };
}

/** Total garbage queued/pending against a player, as reported to clients. */
function incoming(match: Match, playerId: string): number {
  return match.snapshotFor(playerId).players.find((p) => p.id === playerId)?.incomingGarbage ?? -1;
}

describe('Match lifecycle and validation', () => {
  it('ignores inputs before start and after end; rejects malformed payloads', () => {
    const match = new Match({ roomCode: 'ABCDEF', playerIds: ['a', 'b'], seed: 5 });
    expect(match.applyInput('a', 1, 'hardDrop')).toBe('ignored'); // not started
    match.start();
    expect(match.applyInput('a', 0, 'hardDrop')).toBe('rejected');
    expect(match.applyInput('a', 1.5, 'hardDrop')).toBe('rejected');
    expect(match.applyInput('a', 1, 'selfDestruct')).toBe('rejected');
    expect(match.applyInput('nobody', 1, 'hardDrop')).toBe('ignored');
    expect(match.applyInput('a', 1, 'hardDrop')).toBe('ok');
    match.forfeit('b');
    expect(match.ended).toBe(true);
    expect(match.applyInput('a', 2, 'moveLeft')).toBe('ignored');
  });

  it('drops duplicate and out-of-order sequences', () => {
    const match = makeMatch();
    expect(match.applyInput('alice', 1, 'moveLeft')).toBe('ok');
    expect(match.applyInput('alice', 1, 'moveLeft')).toBe('ignored'); // duplicate
    expect(match.applyInput('alice', 5, 'moveRight')).toBe('ok');
    expect(match.applyInput('alice', 3, 'moveRight')).toBe('ignored'); // stale
    expect(match.applyInput('alice', 6, 'moveLeft')).toBe('ok');
  });

  it('both players start from the same seed but independent states', () => {
    const match = makeMatch(7);
    expect(state(match, 'alice').active).toEqual(state(match, 'bob').active);
    expect(state(match, 'alice').next).toEqual(state(match, 'bob').next);
    match.applyInput('alice', 1, 'moveLeft');
    expect(state(match, 'alice').active!.x).toBe(state(match, 'bob').active!.x - 1);
  });

  it('is deterministic: same seed + same input/tick schedule yields identical states', () => {
    const run = (): string => {
      const match = makeMatch(1234);
      match.applyInput('alice', 1, 'hardDrop');
      match.applyInput('bob', 1, 'hardDrop');
      match.applyInput('alice', 2, 'hold');
      for (let i = 0; i < 30; i += 1) match.tick();
      return JSON.stringify(match.snapshotFor('alice').players);
    };
    expect(run()).toBe(run());
  });

  it('advances gravity on fixed ticks', () => {
    const match = makeMatch();
    const y0 = state(match, 'alice').active!.y;
    for (let i = 0; i < 20; i += 1) match.tick(); // 20 * 50ms = 1000ms at level 1
    expect(state(match, 'alice').active!.y).toBe(y0 + 1);
  });
});

describe('garbage attacks and cancellation (server-authoritative)', () => {
  it('a Tetris sends 4 garbage rows to the opponent at their next lock snapshot', () => {
    const match = makeMatch();
    prepareTetris(state(match, 'alice'));
    expect(match.applyInput('alice', 1, 'hardDrop')).toBe('ok');
    expect(incoming(match, 'bob')).toBe(4);
    const snap = match.snapshotFor('bob');
    const bobView = snap.players.find((p) => p.id === 'bob');
    expect(bobView?.incomingGarbage).toBe(4);
    // Garbage applies on bob's next lock, not instantly.
    expect(state(match, 'bob').board[BOTTOM]!.every((c) => c === null)).toBe(true);
  });

  it('combo clears add +1 row per consecutive clear (capped)', () => {
    const match = makeMatch();
    prepareSingle(state(match, 'alice'));
    match.applyInput('alice', 1, 'hardDrop'); // single: base 0, combo 0 -> 0 rows
    expect(incoming(match, 'bob')).toBe(0);
    prepareSingle(state(match, 'alice'));
    match.applyInput('alice', 2, 'hardDrop'); // combo streak 2 -> +1 row
    expect(incoming(match, 'bob')).toBe(1);
  });

  it('outgoing attacks cancel incoming garbage one-for-one before sending', () => {
    const match = makeMatch();
    // Bob lands a Tetris first: Alice now has 4 rows pending.
    prepareTetris(state(match, 'bob'));
    match.applyInput('bob', 1, 'hardDrop');
    expect(incoming(match, 'alice')).toBe(4);
    // Alice counters with a Tetris (attack 4): cancels her 4, sends nothing.
    prepareTetris(state(match, 'alice'));
    match.applyInput('alice', 1, 'hardDrop');
    expect(incoming(match, 'alice')).toBe(0);
    expect(incoming(match, 'bob')).toBe(0);
  });

  it('queued garbage inserts at the lock after next, with a deterministic hole', () => {
    const match = makeMatch();
    prepareTetris(state(match, 'alice'));
    match.applyInput('alice', 1, 'hardDrop');
    // First bob lock flushes the attack into the engine queue (no garbage
    // block has landed yet).
    match.applyInput('bob', 1, 'hardDrop');
    expect(state(match, 'bob').board.flat().includes('G')).toBe(false);
    expect(state(match, 'bob').garbageQueue.reduce((sum, chunk) => sum + chunk.rows, 0)).toBe(4);
    // Second lock inserts it.
    match.applyInput('bob', 2, 'hardDrop');
    const bottomRow = state(match, 'bob').board[BOTTOM]!;
    expect(bottomRow.filter((c) => c === 'G')).toHaveLength(9);
    expect(bottomRow.filter((c) => c === null)).toHaveLength(1);
  });
});

describe('match outcomes', () => {
  it('declares the surviving player the winner on top-out', () => {
    const match = makeMatch();
    const bob = state(match, 'bob');
    // Block the drop so the piece locks entirely inside the hidden buffer.
    for (let x = 0; x < BOARD_COLS; x += 1) {
      fill(bob, x, 2);
      fill(bob, x, 3);
    }
    bob.active = { type: 'O', rotation: 0, x: 4, y: 0 };
    match.applyInput('bob', 1, 'hardDrop');
    expect(match.ended).toBe(true);
    expect(match.result).toMatchObject({ winnerId: 'alice', reason: 'topOut' });
    expect(match.result?.stats.map((s) => s.id)).toEqual(['alice', 'bob']);
  });

  it('declares a draw when both players top out on the same tick', () => {
    const match = makeMatch();
    for (const id of ['alice', 'bob']) {
      const s = state(match, id);
      s.board = s.board.map((row) => row.map(() => null));
      for (let y = 4; y <= BOTTOM - 2; y += 1) {
        for (let x = 0; x < BOARD_COLS; x += 1) {
          if (y >= BOTTOM - 1 || x < 4 || x > 5) fill(s, x, y);
        }
      }
      s.active = { type: 'O', rotation: 0, x: 4, y: BOTTOM - 1 };
      s.lockMs = 490;
      s.lockResets = 15;
    }
    match.tick();
    expect(state(match, 'alice').gameOver).toBe(true);
    expect(state(match, 'bob').gameOver).toBe(true);
    expect(match.ended).toBe(true);
    expect(match.result).toMatchObject({ winnerId: null, reason: 'draw' });
  });

  it('forfeit awards the win to the opponent; unknown forfeiters are ignored', () => {
    const match = makeMatch();
    match.forfeit('ghost');
    expect(match.ended).toBe(false);
    match.forfeit('bob');
    expect(match.result).toMatchObject({ winnerId: 'alice', reason: 'forfeit' });
    match.forfeit('alice');
    expect(match.result?.winnerId).toBe('alice'); // first result wins
  });

  it('does not tick or accept inputs after the match ended', () => {
    const match = makeMatch();
    match.forfeit('bob');
    const before = JSON.stringify(match.snapshotFor('alice').players);
    for (let i = 0; i < 10; i += 1) match.tick();
    expect(match.applyInput('alice', 1, 'hardDrop')).toBe('ignored');
    expect(JSON.stringify(match.snapshotFor('alice').players)).toBe(before);
  });
});

describe('snapshots', () => {
  it('contains both public boards and the recipient-only full state', () => {
    const match = makeMatch();
    const snap = match.snapshotFor('alice');
    expect(snap.tickMs).toBe(50);
    expect(snap.players.map((p) => p.id)).toEqual(['alice', 'bob']);
    for (const player of snap.players) {
      expect(player.board).toHaveLength(20);
      expect(player.board.every((row) => row.length === 10)).toBe(true);
      expect(player.next).toHaveLength(3);
    }
    expect(snap.self.lastInputSeq).toBe(0);
    expect(snap.self.state).toBe(state(match, 'alice'));
    expect(snap.players[0]).not.toHaveProperty('state');
  });

  it('exposes active cells in visible coordinates only', () => {
    const match = makeMatch();
    const view = match.snapshotFor('bob').players[0]!;
    expect(view.activeCells).not.toBeNull();
    expect(view.activeCells!.every((c) => c.y >= 0 && c.y < 20 && c.x >= 0 && c.x < 10)).toBe(true);
  });
});

describe('T-spin attacks and handling', () => {
  it('a T-spin double sends four rows, where a plain double sends one', () => {
    const match = makeMatch();
    const alice = state(match, 'alice');
    alice.board = alice.board.map((row) => row.map(() => null));
    for (let x = 0; x < BOARD_COLS; x += 1) {
      if (x !== 4) fill(alice, x, BOTTOM);
      if (x < 3 || x > 5) fill(alice, x, BOTTOM - 1);
    }
    fill(alice, 3, BOTTOM - 2);
    alice.active = { type: 'T', rotation: 1, x: 3, y: BOTTOM - 2 };
    match.applyInput('alice', 1, 'rotateCw');
    match.applyInput('alice', 2, 'hardDrop');
    expect(incoming(match, 'bob')).toBe(4);
  });

  it('accepts only the offered soft drop speeds', () => {
    const match = makeMatch();
    expect(match.setSoftDrop('alice', 40)).toBe(true);
    expect(match.setSoftDrop('alice', 1_000_000)).toBe(false);
    expect(match.setSoftDrop('alice', '40')).toBe(false);
    expect(state(match, 'alice').softDropFactor).toBe(40);
  });
});
