import { describe, expect, it } from 'vitest';

import { BOARD_COLS, BOARD_ROWS, BUFFER_ROWS, type Cell, type GameEvent } from '@tetris/engine';

import { BoardFx, BoardSnapshot, clearedRowsFor, collapseShifts } from './fx.js';

function emptyBoard(): Cell[][] {
  return Array.from({ length: BOARD_ROWS }, () => new Array<Cell>(BOARD_COLS).fill(null));
}

/** Bottom row full except column 4; a vertical I piece will fill it. */
function almostFullBottom(): Cell[][] {
  const board = emptyBoard();
  for (let x = 0; x < BOARD_COLS; x += 1) if (x !== 4) board[BOARD_ROWS - 1]![x] = 'J';
  return board;
}

const lockEvent = (cells: { x: number; y: number }[]): GameEvent => ({
  type: 'lock',
  piece: 'I',
  cells,
});
const clearEvent = (lines: number): GameEvent => ({
  type: 'lineClear',
  lines,
  points: 100,
  comboBonus: 0,
  backToBack: false,
});

/** Deterministic, cheap rng so particle counts/positions are repeatable. */
function seeded(seed = 7): () => number {
  let s = seed;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 0xffffffff;
  };
}

/** Records canvas calls; just enough surface for BoardFx.draw. */
function recordingCtx() {
  const calls: string[] = [];
  const target = {
    canvas: { width: 600, height: 1200 },
    globalAlpha: 1,
    fillStyle: '',
  } as Record<string, unknown>;
  return {
    calls,
    ctx: new Proxy(target, {
      get(obj, key: string) {
        if (key in obj) return obj[key];
        return (...args: unknown[]) => {
          calls.push(key);
          void args;
        };
      },
      set(obj, key: string, value) {
        obj[key] = value;
        return true;
      },
    }) as unknown as CanvasRenderingContext2D,
  };
}

describe('clearedRowsFor (derives cleared rows from the pre-lock board)', () => {
  it('finds a row completed by the locked piece', () => {
    const before = almostFullBottom();
    const cells = [BOARD_ROWS - 1].map((y) => ({ x: 4, y }));
    expect(clearedRowsFor(before, cells)).toEqual([BOARD_ROWS - 1]);
  });

  it('ignores touched rows that are still incomplete', () => {
    const before = almostFullBottom();
    // Piece lands one row above the gap: row stays incomplete.
    expect(clearedRowsFor(before, [{ x: 4, y: BOARD_ROWS - 2 }])).toEqual([]);
  });

  it('reports every completed row of a multi-line clear, ascending', () => {
    const before = emptyBoard();
    for (const y of [BOARD_ROWS - 1, BOARD_ROWS - 2, BOARD_ROWS - 3, BOARD_ROWS - 4]) {
      for (let x = 0; x < BOARD_COLS; x += 1) if (x !== 9) before[y]![x] = 'S';
    }
    const cells = [BOARD_ROWS - 4, BOARD_ROWS - 3, BOARD_ROWS - 2, BOARD_ROWS - 1].map((y) => ({
      x: 9,
      y,
    }));
    expect(clearedRowsFor(before, cells)).toEqual([
      BOARD_ROWS - 4,
      BOARD_ROWS - 3,
      BOARD_ROWS - 2,
      BOARD_ROWS - 1,
    ]);
  });
});

describe('collapseShifts', () => {
  it('shifts surviving rows down by the number of cleared rows beneath them', () => {
    const bottom = BOARD_ROWS - 1;
    const shifts = collapseShifts([bottom]);
    // The row that now sits at the bottom came from one row up: it fell by 1.
    expect(shifts[bottom]).toBe(1);
    expect(shifts[bottom - 5]).toBe(1);
    // The freshly emptied top row has no origin; rows above any clear that stay put don't shift.
    expect(collapseShifts([])).toEqual(new Array(BOARD_ROWS).fill(0));
  });

  it('handles non-adjacent clears', () => {
    const shifts = collapseShifts([10, 20]);
    expect(shifts[23]).toBe(0); // below both clears
    expect(shifts[21]).toBe(0);
    expect(shifts[20]).toBe(1); // came from above row 20 but below row 10
    expect(shifts[12]).toBe(1);
    expect(shifts[11]).toBe(2); // first row that sat above both clears
    expect(shifts[10]).toBe(2);
    expect(shifts[5]).toBe(2);
  });
});

describe('BoardFx', () => {
  const t0 = 1000;

  it('is inert when disabled (reduced motion)', () => {
    const fx = new BoardFx({ enabled: false, rng: seeded() });
    fx.onEvents(
      [{ type: 'hardDrop', distance: 10, points: 20 }, lockEvent([{ x: 4, y: 23 }]), clearEvent(1)],
      almostFullBottom(),
      t0,
    );
    expect(fx.active).toBe(false);
    expect(fx.shake(t0 + 10)).toEqual({ x: 0, y: 0 });
    expect(fx.rowOffset(23, t0 + 10)).toBe(0);
  });

  it('a line clear spawns beams/particles, eases the stack down, then settles to nothing', () => {
    const fx = new BoardFx({ rng: seeded() });
    const before = almostFullBottom();
    fx.onEvents([lockEvent([{ x: 4, y: BOARD_ROWS - 1 }]), clearEvent(1)], before, t0);
    expect(fx.active).toBe(true);

    // Right after the clear, surviving rows start visually higher...
    expect(fx.rowOffset(BOARD_ROWS - 1, t0)).toBeLessThan(0);
    // ...and have eased fully into place afterwards.
    expect(fx.rowOffset(BOARD_ROWS - 1, t0 + 400)).toBe(0);

    const { ctx, calls } = recordingCtx();
    fx.draw(ctx, t0 + 60);
    expect(calls.filter((c) => c === 'fillRect').length).toBeGreaterThan(10);

    // Everything is pruned once its lifetime has elapsed.
    fx.draw(ctx, t0 + 5000);
    expect(fx.active).toBe(false);
  });

  it('bigger clears shake harder; shake decays to zero', () => {
    const magnitude = (lines: number): number => {
      const fx = new BoardFx({ rng: () => 1 }); // rng=1 -> offset == +amplitude
      fx.onEvents(
        [lockEvent([{ x: 4, y: BOARD_ROWS - 1 }]), clearEvent(lines)],
        almostFullBottom(),
        t0,
      );
      return Math.abs(fx.shake(t0).x);
    };
    expect(magnitude(4)).toBeGreaterThan(magnitude(2));
    expect(magnitude(2)).toBeGreaterThan(magnitude(1));

    const fx = new BoardFx({ rng: () => 1 });
    fx.onEvents([lockEvent([{ x: 4, y: BOARD_ROWS - 1 }]), clearEvent(4)], almostFullBottom(), t0);
    expect(fx.shake(t0 + 10_000)).toEqual({ x: 0, y: 0 });
  });

  it('a hard drop leaves a streak + dust and a small shake, scaled by distance', () => {
    const near = new BoardFx({ rng: () => 1 });
    near.onEvents(
      [{ type: 'hardDrop', distance: 2, points: 4 }, lockEvent([{ x: 4, y: BUFFER_ROWS + 5 }])],
      emptyBoard(),
      t0,
    );
    const far = new BoardFx({ rng: () => 1 });
    far.onEvents(
      [{ type: 'hardDrop', distance: 16, points: 32 }, lockEvent([{ x: 4, y: BUFFER_ROWS + 19 }])],
      emptyBoard(),
      t0,
    );
    expect(near.active && far.active).toBe(true);
    expect(Math.abs(far.shake(t0).x)).toBeGreaterThan(Math.abs(near.shake(t0).x));
  });

  it('a plain soft lock pulses but never shakes or spawns particles', () => {
    const fx = new BoardFx({ rng: seeded() });
    fx.onEvents([lockEvent([{ x: 4, y: BUFFER_ROWS + 10 }])], emptyBoard(), t0);
    expect(fx.active).toBe(true); // lock pulse
    expect(fx.shake(t0)).toEqual({ x: 0, y: 0 });
  });

  it('caps particles under heavy load and clears on reset', () => {
    const fx = new BoardFx({ rng: seeded() });
    const before = emptyBoard();
    for (const y of [BOARD_ROWS - 1, BOARD_ROWS - 2, BOARD_ROWS - 3, BOARD_ROWS - 4]) {
      for (let x = 0; x < BOARD_COLS; x += 1) before[y]![x] = 'Z';
    }
    const cells = [{ x: 0, y: BOARD_ROWS - 1 }];
    for (let i = 0; i < 20; i += 1) fx.onEvents([lockEvent(cells), clearEvent(4)], before, t0 + i);
    const { ctx, calls } = recordingCtx();
    fx.draw(ctx, t0 + 30);
    // 260-particle cap + a bounded number of beams/pulses/streaks: far below the uncapped ~3000.
    expect(calls.filter((c) => c === 'fillRect').length).toBeLessThan(400);
    fx.reset();
    expect(fx.active).toBe(false);
  });
});

describe('BoardSnapshot', () => {
  it('copies by value into reused rows (later board mutation does not leak in)', () => {
    const snap = new BoardSnapshot();
    const rowsRef = snap.rows;
    const board = emptyBoard();
    board[10]![3] = 'T';
    snap.copyFrom(board);
    board[10]![3] = null;
    expect(snap.rows[10]![3]).toBe('T');
    expect(snap.rows).toBe(rowsRef); // no per-frame allocation
  });
});
