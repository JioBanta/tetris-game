import { describe, expect, it } from 'vitest';

import { applyAction, BOARD_COLS, BOARD_ROWS, canShift, createGame, update } from './index.js';
import type { GameEvent, GameState } from './index.js';

const BOTTOM = BOARD_ROWS - 1;

/** A T-spin double slot under an overhang; the T waits pointing right. */
function doubleSlot(): GameState {
  const state = createGame(1);
  for (let x = 0; x < BOARD_COLS; x += 1) {
    if (x !== 4) state.board[BOTTOM]![x] = 'J';
    if (x < 3 || x > 5) state.board[BOTTOM - 1]![x] = 'J';
  }
  state.board[BOTTOM - 2]![3] = 'J';
  state.active = { type: 'T', rotation: 1, x: 3, y: BOTTOM - 2 };
  return state;
}

const clear = (events: GameEvent[]) => events.find((event) => event.type === 'lineClear');

describe('T-spins', () => {
  it('scores a rotated-in T-spin double and keeps the back-to-back chain', () => {
    const state = doubleSlot();
    state.backToBack = true;
    applyAction(state, 'rotateCw');
    const events = applyAction(state, 'hardDrop');
    expect(clear(events)).toMatchObject({ lines: 2, spin: 'full', points: 1800, backToBack: true });
    expect(state.backToBack).toBe(true);
  });

  it('is a plain double when the T was not rotated into place', () => {
    const state = doubleSlot();
    state.active = { type: 'T', rotation: 2, x: 3, y: BOTTOM - 2 };
    const event = clear(applyAction(state, 'hardDrop'));
    expect(event).toMatchObject({ lines: 2, points: 300 });
    expect(event).not.toHaveProperty('spin');
  });

  it('scores a mini spin that clears nothing without breaking the chain', () => {
    const state = createGame(1);
    state.board[BOTTOM - 1]![3] = 'J';
    state.backToBack = true;
    state.active = { type: 'T', rotation: 0, x: 3, y: BOTTOM - 1 };
    state.spinKick = 0;
    const events = applyAction(state, 'hardDrop');
    expect(events).toContainEqual({ type: 'tSpin', mini: true, points: 100 });
    expect([state.score, state.backToBack]).toEqual([100, true]);
  });

  it('forgets the rotation once the piece moves again', () => {
    const state = createGame(1);
    state.active = { type: 'T', rotation: 0, x: 3, y: 8 };
    applyAction(state, 'rotateCw');
    expect(state.spinKick).toBe(0);
    applyAction(state, 'moveLeft');
    expect(state.spinKick).toBeNull();
  });
});

describe('handling support', () => {
  it('soft drops at the player’s chosen speed', () => {
    const state = createGame(1);
    state.softDropFactor = 1000;
    const startY = state.active!.y;
    applyAction(state, 'softDropOn');
    update(state, 10);
    expect(state.active!.y - startY).toBe(10);
  });

  it('knows when a wall stops sideways movement', () => {
    const state = createGame(1);
    state.active = { type: 'O', rotation: 0, x: 0, y: 8 };
    expect([canShift(state, -1), canShift(state, 1)]).toEqual([false, true]);
  });
});
