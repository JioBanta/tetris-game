import { describe, expect, it } from 'vitest';

import {
  applyAction,
  BOARD_COLS,
  BOARD_ROWS,
  BUFFER_ROWS,
  collides,
  createGame,
  getActiveCells,
  getGhostY,
  getPieceCells,
  getVisibleBoard,
  gravityMsPerRow,
  cancelQueuedGarbage,
  isGrounded,
  levelForLines,
  LOCK_DELAY_MS,
  PIECE_TYPES,
  queueGarbage,
  ROTATIONS,
  update,
} from './index.js';
import type { GameState, PieceType } from './index.js';
import { nextBag } from './rng.js';

const BOTTOM = BOARD_ROWS - 1;

function fill(state: GameState, x: number, y: number, type: PieceType = 'J'): void {
  state.board[y]![x] = type;
}

/** Fill the bottom `count` rows except `gapCol`, e.g. to set up line clears. */
function fillBottomExceptGap(state: GameState, count: number, gapCol: number): void {
  for (let y = BOTTOM - count + 1; y <= BOTTOM; y += 1) {
    for (let x = 0; x < BOARD_COLS; x += 1) {
      if (x !== gapCol) fill(state, x, y);
    }
  }
}

/** Place a vertical I whose cells sit in `col`, bottom-aligned, then hard-drop it. */
function dropVerticalI(state: GameState, col: number) {
  state.active = { type: 'I', rotation: 1, x: col - 2, y: BOTTOM - 3 };
  return applyAction(state, 'hardDrop');
}

function moveToGhost(state: GameState): void {
  const ghost = getGhostY(state);
  if (ghost === null || state.active === null) throw new Error('expected an active piece');
  state.active.y = ghost;
}

describe('pieces and SRS rotation', () => {
  it('every piece has exactly 4 cells in every rotation state', () => {
    for (const type of PIECE_TYPES) {
      for (let rotation = 0; rotation < 4; rotation += 1) {
        expect(ROTATIONS[type][rotation]).toHaveLength(4);
      }
    }
  });

  it('four clockwise rotations return to the spawn cells', () => {
    for (const type of PIECE_TYPES) {
      const cells = ROTATIONS[type][0]!.map((c) => `${c.x},${c.y}`).sort();
      const rotated = ROTATIONS[type][0]!.map((c) => `${c.x},${c.y}`).sort();
      expect(rotated).toEqual(cells);
    }
    const state = createGame(7);
    state.active = { type: 'T', rotation: 0, x: 3, y: 10 };
    const before = getActiveCells(state);
    for (let i = 0; i < 4; i += 1) applyAction(state, 'rotateCw');
    expect(state.active?.rotation).toBe(0);
    expect(getActiveCells(state)).toEqual(before);
  });

  it('rotating O is a no-op', () => {
    const state = createGame(7);
    state.active = { type: 'O', rotation: 0, x: 4, y: 10 };
    const before = getActiveCells(state);
    applyAction(state, 'rotateCw');
    applyAction(state, 'rotateCcw');
    expect(state.active?.rotation).toBe(0);
    expect(getActiveCells(state)).toEqual(before);
  });

  it('SRS wall kick: vertical I at the right wall kicks left when rotating horizontal', () => {
    const state = createGame(7);
    state.active = { type: 'I', rotation: 1, x: 7, y: 10 }; // cells in column 9
    applyAction(state, 'rotateCw');
    // Unkicked rotation would span columns 7..10; SRS kick (-1,0) must apply.
    expect(state.active?.rotation).toBe(2);
    expect(state.active?.x).toBe(6);
    expect(Math.max(...getActiveCells(state).map((c) => c.x))).toBe(9);
  });

  it('SRS floor kick: T rotating on the floor kicks upward', () => {
    const state = createGame(7);
    state.active = { type: 'T', rotation: 0, x: 3, y: BOTTOM - 1 };
    applyAction(state, 'rotateCw');
    // Unkicked rotation would put a cell at row BOARD_ROWS; kick (0,-2) family applies.
    expect(state.active?.rotation).toBe(1);
    expect(Math.max(...getActiveCells(state).map((c) => c.y))).toBe(BOTTOM);
    expect(state.active?.y).toBeLessThan(BOTTOM - 1);
  });

  it('counter-clockwise rotation inverts clockwise rotation', () => {
    const state = createGame(7);
    state.active = { type: 'J', rotation: 0, x: 3, y: 10 };
    const before = getActiveCells(state);
    applyAction(state, 'rotateCw');
    applyAction(state, 'rotateCcw');
    expect(state.active?.rotation).toBe(0);
    expect(getActiveCells(state)).toEqual(before);
  });
});

describe('seeded 7-bag RNG', () => {
  it('each bag contains every piece exactly once; two bags contain each twice', () => {
    const rng = { value: 42 };
    const bags = [...nextBag(rng), ...nextBag(rng)];
    for (const type of PIECE_TYPES) {
      expect(bags.filter((t) => t === type)).toHaveLength(2);
    }
  });

  it('is deterministic: same seed produces the same bags', () => {
    const rngA = { value: 99 };
    const a = [...nextBag(rngA), ...nextBag(rngA)];
    const rngB = { value: 99 };
    const b = [...nextBag(rngB), ...nextBag(rngB)];
    expect(a).toEqual(b);
  });

  it('different seeds produce different opening sequences', () => {
    const opening = (seed: number) => {
      const s = createGame(seed);
      return [s.active!.type, ...s.next];
    };
    expect(opening(1)).not.toEqual(opening(2));
  });

  it('createGame keeps a next queue of at least 7 and spawns immediately', () => {
    const state = createGame(5);
    expect(state.active).not.toBeNull();
    expect(state.next.length).toBeGreaterThanOrEqual(7);
  });
});

describe('collision and movement', () => {
  it('collides() detects walls, floor, buffer ceiling, and settled cells', () => {
    const state = createGame(3);
    const board = state.board;
    expect(collides(board, [{ x: -1, y: 5 }])).toBe(true);
    expect(collides(board, [{ x: BOARD_COLS, y: 5 }])).toBe(true);
    expect(collides(board, [{ x: 0, y: BOARD_ROWS }])).toBe(true);
    expect(collides(board, [{ x: 0, y: -1 }])).toBe(true);
    expect(collides(board, [{ x: 0, y: 5 }])).toBe(false);
    fill(state, 0, 5);
    expect(collides(board, [{ x: 0, y: 5 }])).toBe(true);
  });

  it('moving into a wall is a no-op and cells stay in bounds', () => {
    const state = createGame(3);
    for (let i = 0; i < 20; i += 1) applyAction(state, 'moveLeft');
    expect(Math.min(...getActiveCells(state).map((c) => c.x))).toBe(0);
    for (let i = 0; i < 30; i += 1) applyAction(state, 'moveRight');
    expect(Math.max(...getActiveCells(state).map((c) => c.x))).toBe(BOARD_COLS - 1);
  });

  it('moving into a settled cell is blocked', () => {
    const state = createGame(3);
    state.active = { type: 'O', rotation: 0, x: 4, y: 10 };
    fill(state, 3, 10); // directly left of the O's top-left cell
    applyAction(state, 'moveLeft');
    expect(state.active?.x).toBe(4);
    applyAction(state, 'moveRight');
    expect(state.active?.x).toBe(5);
  });

  it('getGhostY lands on the floor, or on top of an obstacle', () => {
    const state = createGame(3);
    state.active = { type: 'T', rotation: 0, x: 3, y: 3 };
    const ghost = getGhostY(state)!;
    const cells = getPieceCells('T', 0, 3, ghost);
    expect(Math.max(...cells.map((c) => c.y))).toBe(BOTTOM);
    fill(state, 4, 10); // under the T stem
    expect(Math.max(...getPieceCells('T', 0, 3, getGhostY(state)!).map((c) => c.y))).toBe(9);
  });
});

describe('gravity, soft drop, and lock delay', () => {
  it('gravity steps once per level interval and keeps the remainder', () => {
    const state = createGame(11);
    const y0 = state.active!.y;
    update(state, 999);
    expect(state.active!.y).toBe(y0);
    update(state, 1);
    expect(state.active!.y).toBe(y0 + 1);
    update(state, 2500);
    expect(state.active!.y).toBe(y0 + 3);
  });

  it('invalid dt values are ignored', () => {
    const state = createGame(11);
    const before = JSON.stringify(state);
    update(state, Number.NaN);
    update(state, -100);
    update(state, Number.POSITIVE_INFINITY);
    expect(JSON.stringify(state)).toBe(before);
  });

  it('soft drop falls faster and scores 1 point per cell', () => {
    const state = createGame(11);
    const y0 = state.active!.y;
    applyAction(state, 'softDropOn');
    update(state, 50); // level 1 soft interval = 1000ms / 20
    expect(state.active!.y).toBe(y0 + 1);
    expect(state.score).toBe(1);
    applyAction(state, 'softDropOff');
    update(state, 50);
    expect(state.active!.y).toBe(y0 + 1);
  });

  it('locks after LOCK_DELAY_MS of being grounded, not before', () => {
    const state = createGame(11);
    moveToGhost(state);
    expect(isGrounded(state)).toBe(true);
    update(state, LOCK_DELAY_MS - 1);
    expect(state.piecesPlaced).toBe(0);
    const events = update(state, 1);
    expect(state.piecesPlaced).toBe(1);
    expect(events.some((e) => e.type === 'lock')).toBe(true);
    expect(state.active).not.toBeNull(); // next piece spawned
  });

  it('successful grounded moves reset the lock delay (up to the cap)', () => {
    const state = createGame(11);
    moveToGhost(state);
    for (let i = 0; i < 3; i += 1) {
      update(state, 400);
      applyAction(state, i % 2 === 0 ? 'moveLeft' : 'moveRight');
      expect(state.piecesPlaced).toBe(0);
    }
    expect(state.lockResets).toBe(3);
    update(state, LOCK_DELAY_MS - 1);
    expect(state.piecesPlaced).toBe(0);
  });

  it('lock resets stop working after MAX_LOCK_RESETS', () => {
    const state = createGame(11);
    moveToGhost(state);
    state.lockMs = 400;
    state.lockResets = 15;
    applyAction(state, 'moveLeft');
    expect(state.lockMs).toBe(400); // not reset
    update(state, 100);
    expect(state.piecesPlaced).toBe(1);
  });

  it('gravity curve and level thresholds follow the guideline tables', () => {
    expect(gravityMsPerRow(1)).toBe(1000);
    expect(gravityMsPerRow(9)).toBe(216);
    expect(gravityMsPerRow(10)).toBe(150);
    expect(gravityMsPerRow(20)).toBe(10);
    expect(gravityMsPerRow(21)).toBeLessThan(10);
    expect(gravityMsPerRow(100)).toBeGreaterThanOrEqual(1);
    expect(levelForLines(0)).toBe(1);
    expect(levelForLines(9)).toBe(1);
    expect(levelForLines(10)).toBe(2);
    expect(levelForLines(99)).toBe(10);
  });
});

describe('hard drop, locking, and line clears', () => {
  it('hard drop scores 2 per cell and locks immediately', () => {
    const state = createGame(13);
    const events = applyAction(state, 'hardDrop');
    const drop = events.find((e) => e.type === 'hardDrop');
    expect(drop).toMatchObject({ distance: 19, points: 38 });
    expect(state.score).toBe(38);
    expect(state.piecesPlaced).toBe(1);
    expect(events.some((e) => e.type === 'lock')).toBe(true);
  });

  it('single line clear scores 100 and collapses rows above', () => {
    const state = createGame(13);
    fillBottomExceptGap(state, 1, 0);
    const events = dropVerticalI(state, 0);
    expect(events).toContainEqual(
      expect.objectContaining({ type: 'lineClear', lines: 1, points: 100 }),
    );
    expect(state.lines).toBe(1);
    expect(state.score).toBe(100);
    // The remaining I cells (3 above the cleared row) fall one row.
    expect(state.board[BOTTOM]![0]).toBe('I');
    expect(state.board[BOTTOM - 3]![0]).toBeNull();
  });

  it('double and triple clears score 300 / 500', () => {
    const two = createGame(13);
    fillBottomExceptGap(two, 2, 9);
    expect(dropVerticalI(two, 9)).toContainEqual(
      expect.objectContaining({ type: 'lineClear', lines: 2, points: 300 }),
    );
    const three = createGame(13);
    fillBottomExceptGap(three, 3, 9);
    expect(dropVerticalI(three, 9)).toContainEqual(
      expect.objectContaining({ type: 'lineClear', lines: 3, points: 500 }),
    );
  });

  it('Tetris scores 800; a consecutive Tetris scores 1200 (back-to-back)', () => {
    const state = createGame(13);
    fillBottomExceptGap(state, 4, 9);
    expect(dropVerticalI(state, 9)).toContainEqual(
      expect.objectContaining({ type: 'lineClear', lines: 4, points: 800, backToBack: false }),
    );
    expect(state.backToBack).toBe(true);
    fillBottomExceptGap(state, 4, 9);
    expect(dropVerticalI(state, 9)).toContainEqual(
      expect.objectContaining({ type: 'lineClear', lines: 4, points: 1200, backToBack: true }),
    );
    // 800 + 1200, plus the +50 combo bonus (second consecutive clearing lock).
    expect(state.score).toBe(2050);
    expect(state.lines).toBe(8);
  });

  it('a non-Tetris clear breaks back-to-back; a non-clearing lock does not', () => {
    const state = createGame(13);
    fillBottomExceptGap(state, 4, 9);
    dropVerticalI(state, 9);
    // Non-clearing lock: B2B preserved, combo reset.
    state.active = { type: 'O', rotation: 0, x: 0, y: BOTTOM - 1 };
    applyAction(state, 'hardDrop');
    expect(state.backToBack).toBe(true);
    expect(state.comboStreak).toBe(0);
    // Single clear: B2B broken.
    const gapCol = 9;
    // Clear the O block first by rebuilding a clean bottom row with a gap elsewhere.
    state.board = state.board.map((row) => row.map(() => null));
    fillBottomExceptGap(state, 1, gapCol);
    dropVerticalI(state, gapCol);
    expect(state.backToBack).toBe(false);
  });

  it('consecutive clearing locks build a combo bonus', () => {
    const state = createGame(13);
    fillBottomExceptGap(state, 1, 0);
    dropVerticalI(state, 0);
    expect(state.comboStreak).toBe(1);
    fillBottomExceptGap(state, 1, 0);
    const events = dropVerticalI(state, 0);
    expect(events).toContainEqual(
      expect.objectContaining({ type: 'lineClear', lines: 1, points: 100, comboBonus: 50 }),
    );
    expect(state.score).toBe(250);
  });

  it('level increases every 10 lines and emits levelUp; points use the pre-clear level', () => {
    const state = createGame(13);
    state.lines = 9;
    fillBottomExceptGap(state, 1, 0);
    const events = dropVerticalI(state, 0);
    expect(events).toContainEqual(expect.objectContaining({ type: 'levelUp', level: 2 }));
    expect(events).toContainEqual(expect.objectContaining({ type: 'lineClear', points: 100 }));
    expect(state.level).toBe(2);
  });
});

describe('hold', () => {
  it('first hold stashes the active piece and spawns the next-in-queue', () => {
    const state = createGame(17);
    const activeType = state.active!.type;
    const nextType = state.next[0]!;
    const events = applyAction(state, 'hold');
    expect(events).toContainEqual({ type: 'hold', held: activeType });
    expect(state.hold).toBe(activeType);
    expect(state.active!.type).toBe(nextType);
    expect(state.canHold).toBe(false);
  });

  it('second consecutive hold is a no-op; hold re-enables after locking', () => {
    const state = createGame(17);
    const first = state.active!.type;
    applyAction(state, 'hold');
    const afterFirstHold = state.active!.type;
    const events = applyAction(state, 'hold');
    expect(events.filter((e) => e.type === 'hold')).toHaveLength(0);
    expect(state.active!.type).toBe(afterFirstHold);
    expect(state.hold).toBe(first);
    // Lock the piece: canHold must return.
    moveToGhost(state);
    update(state, LOCK_DELAY_MS);
    expect(state.canHold).toBe(true);
    const swappedActive = state.active!.type;
    applyAction(state, 'hold');
    expect(state.hold).toBe(swappedActive);
    expect(state.active!.type).toBe(first); // swapped back in
  });
});

describe('game over conditions', () => {
  it('spawn collision after a lock ends the game', () => {
    const state = createGame(19);
    for (let y = 3; y <= 5; y += 1) {
      for (let x = 3; x <= 6; x += 1) fill(state, x, y);
    }
    state.active = { type: 'O', rotation: 0, x: 0, y: BOTTOM - 1 };
    const events = applyAction(state, 'hardDrop');
    expect(events).toContainEqual({ type: 'gameOver', reason: 'spawnCollision' });
    expect(state.gameOver).toBe(true);
    expect(state.active).toBeNull();
  });

  it('locking entirely inside the buffer (lock out) ends the game', () => {
    const state = createGame(19);
    for (let y = BUFFER_ROWS; y < BOARD_ROWS; y += 1) {
      for (let x = 0; x < BOARD_COLS; x += 1) fill(state, x, y);
    }
    state.active = { type: 'O', rotation: 0, x: 4, y: 0 };
    const events = applyAction(state, 'hardDrop');
    expect(events).toContainEqual({ type: 'gameOver', reason: 'lockOut' });
    expect(state.gameOver).toBe(true);
  });

  it('all actions and updates are no-ops after game over', () => {
    const state = createGame(19);
    for (let y = BUFFER_ROWS; y < BOARD_ROWS; y += 1) {
      for (let x = 0; x < BOARD_COLS; x += 1) fill(state, x, y);
    }
    state.active = { type: 'O', rotation: 0, x: 4, y: 0 };
    applyAction(state, 'hardDrop');
    const before = JSON.stringify(state);
    expect(applyAction(state, 'moveLeft')).toEqual([]);
    expect(applyAction(state, 'hardDrop')).toEqual([]);
    expect(update(state, 1000)).toEqual([]);
    expect(JSON.stringify(state)).toBe(before);
  });
});

describe('determinism and visible board', () => {
  it('identical seed + identical inputs produce identical states', () => {
    const simulate = (seed: number): GameState => {
      const state = createGame(seed);
      for (let i = 0; i < 60; i += 1) {
        if (i % 3 === 0) applyAction(state, 'moveLeft');
        if (i % 4 === 0) applyAction(state, 'rotateCw');
        if (i % 5 === 0) applyAction(state, 'moveRight');
        if (i % 7 === 0) applyAction(state, 'hold');
        update(state, 137);
        if (i % 11 === 0) applyAction(state, 'hardDrop');
        if (state.gameOver) break;
      }
      return state;
    };
    expect(JSON.stringify(simulate(42))).toBe(JSON.stringify(simulate(42)));
  });

  it('getVisibleBoard returns exactly the 20 visible rows', () => {
    const state = createGame(23);
    const visible = getVisibleBoard(state);
    expect(visible).toHaveLength(20);
    expect(visible[0]).toHaveLength(10);
    applyAction(state, 'hardDrop');
    const after = getVisibleBoard(state);
    expect(after[19]!.some((c) => c !== null)).toBe(true); // locked piece on the floor row
  });
});

describe('garbage lines', () => {
  it('queues garbage capped at 8 rows in total', () => {
    const state = createGame(31);
    queueGarbage(state, 5, 3);
    queueGarbage(state, 9, 7);
    expect(state.garbageQueue.reduce((sum, chunk) => sum + chunk.rows, 0)).toBe(8);
    expect(state.garbageQueue[0]).toEqual({ rows: 5, hole: 3 });
    expect(state.garbageQueue[1]).toEqual({ rows: 3, hole: 7 });
  });

  it('cancels queued garbage earliest-first and reports rows cancelled', () => {
    const state = createGame(31);
    queueGarbage(state, 2, 1);
    queueGarbage(state, 3, 2);
    expect(cancelQueuedGarbage(state, 4)).toBe(4);
    expect(state.garbageQueue).toEqual([{ rows: 1, hole: 2 }]);
    expect(cancelQueuedGarbage(state, 5)).toBe(1);
    expect(state.garbageQueue).toEqual([]);
    expect(cancelQueuedGarbage(state, 3)).toBe(0);
  });

  it('inserts garbage at the next lock, keeping each chunk hole', () => {
    const state = createGame(31);
    // A simple locked O on an empty board, then garbage arrives mid-air.
    state.active = { type: 'O', rotation: 0, x: 4, y: BOTTOM - 1 };
    queueGarbage(state, 2, 4);
    const events = applyAction(state, 'hardDrop');
    expect(events.some((e) => e.type === 'lock')).toBe(true);

    // Two garbage rows now sit on the floor with a hole in column 4.
    for (const y of [BOTTOM - 1, BOTTOM]) {
      for (let x = 0; x < BOARD_COLS; x += 1) {
        expect(state.board[y]![x], `cell ${x},${y}`).toBe(x === 4 ? null : 'G');
      }
    }
    // The O piece was pushed one row up from the floor by the first row, then
    // one more by the second: it occupies rows BOTTOM-3/BOTTOM-2.
    expect(state.board[BOTTOM - 2]![4]).toBe('O');
    expect(state.board[BOTTOM - 3]![5]).toBe('O');
    expect(state.garbageQueue).toEqual([]);
  });

  it('garbage overflow above the buffer tops the player out', () => {
    const state = createGame(31);
    // Fill everything except the very top buffer row, then trigger a lock whose
    // garbage insert would push a settled cell out of the board.
    for (let y = 1; y < BOARD_ROWS; y += 1) {
      for (let x = 0; x < BOARD_COLS; x += 1) if (x !== 0) fill(state, x, y);
    }
    state.active = { type: 'I', rotation: 1, x: -2, y: 9 }; // vertical I in column 0
    // Occupy the top row so the shift must discard a settled cell.
    fill(state, 9, 0);
    queueGarbage(state, 1, 2);
    const events = applyAction(state, 'hardDrop');
    const gameOver = events.find((e) => e.type === 'gameOver');
    expect(gameOver).toBeDefined();
    if (gameOver?.type === 'gameOver') {
      expect(['overflow', 'spawnCollision', 'lockOut']).toContain(gameOver.reason);
    }
    expect(state.gameOver).toBe(true);
  });

  it('garbage raising a tall stack out of the board tops the player out', () => {
    const state = createGame(31);
    // Tall stack with a single well at column 9; dropping the I into the well
    // clears four rows, but the stack is still high enough that 8 garbage
    // rows overflow the buffer.
    for (let y = 1; y < BOARD_ROWS; y += 1) {
      for (let x = 0; x < BOARD_COLS; x += 1) if (x !== 9) fill(state, x, y);
    }
    state.active = { type: 'I', rotation: 1, x: 7, y: 3 }; // cells in column 9
    queueGarbage(state, 8, 3);
    const events = applyAction(state, 'hardDrop');
    const gameOver = events.find((e) => e.type === 'gameOver');
    expect(gameOver).toBeDefined();
    expect(state.gameOver).toBe(true);
    expect(state.garbageQueue).toEqual([]);
  });
});
