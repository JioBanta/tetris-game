import { getKickOffsets, getPieceCells, SPAWN_POSITION } from './pieces.js';
import { nextBag } from './rng.js';
import type {
  ActivePiece,
  Cell,
  GameAction,
  GameEvent,
  GameState,
  PieceType,
  Vec,
} from './types.js';
import { BOARD_COLS, BOARD_ROWS, BUFFER_ROWS } from './types.js';

/** Guideline lock delay. */
export const LOCK_DELAY_MS = 500;
/** Total incoming garbage rows that can be queued at once. */
export const MAX_QUEUED_GARBAGE = 8;

/** Queue incoming garbage rows (capped in total) for insertion at the next lock. */
export function queueGarbage(state: GameState, rows: number, hole: number): void {
  if (!Number.isFinite(rows) || rows <= 0) return;
  const queued = state.garbageQueue.reduce((sum, chunk) => sum + chunk.rows, 0);
  const accepted = Math.min(Math.floor(rows), MAX_QUEUED_GARBAGE - queued);
  if (accepted <= 0) return;
  const safeHole = Math.max(0, Math.min(BOARD_COLS - 1, Math.floor(hole)));
  state.garbageQueue.push({ rows: accepted, hole: safeHole });
}

/**
 * Cancel queued incoming garbage (earliest chunks first) against an outgoing
 * attack. Returns the number of rows actually cancelled.
 */
export function cancelQueuedGarbage(state: GameState, rows: number): number {
  let remaining = Math.max(0, Math.floor(rows));
  let cancelled = 0;
  while (remaining > 0 && state.garbageQueue.length > 0) {
    const chunk = state.garbageQueue[0]!;
    const take = Math.min(chunk.rows, remaining);
    chunk.rows -= take;
    remaining -= take;
    cancelled += take;
    if (chunk.rows === 0) state.garbageQueue.shift();
  }
  return cancelled;
}
/** Max successful grounded move/rotate resets before lock delay stops resetting. */
export const MAX_LOCK_RESETS = 15;
/** Soft drop falls at 20 cells per gravity interval (guideline "20G" feel). */
export const SOFT_DROP_FACTOR = 20;
/** Selectable soft drop speeds: slow, normal, fast, instant. */
export const SOFT_DROP_FACTORS: readonly number[] = [10, SOFT_DROP_FACTOR, 40, 1000];

const LINE_POINTS = [0, 100, 300, 500, 800] as const;
/** Guideline T-spin points, indexed by lines cleared. */
const SPIN_POINTS = { full: [400, 800, 1200, 1600], mini: [100, 200, 400] } as const;

/** Guideline gravity curve: milliseconds per cell by level (index = level-1). */
const GRAVITY_TABLE_MS = [
  1000, 793, 716, 630, 555, 467, 380, 300, 216, 150, 120, 90, 70, 50, 40, 30, 20, 15, 12, 10,
] as const;

export function gravityMsPerRow(level: number): number {
  const lvl = Math.max(1, Math.floor(level));
  if (lvl <= GRAVITY_TABLE_MS.length) return GRAVITY_TABLE_MS[lvl - 1]!;
  // Beyond level 20 keep accelerating geometrically, floored at 1ms/row.
  return Math.max(1, 10 * Math.pow(0.85, lvl - GRAVITY_TABLE_MS.length));
}

export function levelForLines(lines: number): number {
  return Math.floor(Math.max(0, lines) / 10) + 1;
}

function emptyRow(): Cell[] {
  return Array.from({ length: BOARD_COLS }, () => null);
}

export function createBoard(): Cell[][] {
  return Array.from({ length: BOARD_ROWS }, emptyRow);
}

/** True if any cell is outside the board or overlaps a settled cell. */
export function collides(board: readonly (readonly Cell[])[], cells: readonly Vec[]): boolean {
  for (const c of cells) {
    if (c.x < 0 || c.x >= BOARD_COLS || c.y < 0 || c.y >= BOARD_ROWS) return true;
    if (board[c.y]![c.x] !== null) return true;
  }
  return false;
}

export function getActiveCells(state: GameState): Vec[] {
  if (state.active === null) return [];
  const { type, rotation, x, y } = state.active;
  return getPieceCells(type, rotation, x, y);
}

/** True when the active piece cannot move one row further down. */
export function isGrounded(state: GameState): boolean {
  if (state.active === null) return false;
  const cells = getActiveCells(state).map((c) => ({ x: c.x, y: c.y + 1 }));
  return collides(state.board, cells);
}

/** True when the active piece can move one column in direction `dx`. */
export function canShift(state: GameState, dx: -1 | 1): boolean {
  if (state.active === null) return false;
  const cells = getActiveCells(state).map((c) => ({ x: c.x + dx, y: c.y }));
  return !collides(state.board, cells);
}

/**
 * Three-corner T-spin rule. The T must have rotated into place, with three of
 * the four corners around its centre blocked. It is a full spin when both
 * corners beside the point are blocked, or the last wall kick was used.
 */
export function detectTSpin(state: GameState): 'none' | 'mini' | 'full' {
  const active = state.active;
  if (active === null || active.type !== 'T' || state.spinKick === null) return 'none';
  const blocked = (dx: number, dy: number): boolean => {
    const x = active.x + dx;
    const y = active.y + dy;
    return x < 0 || x >= BOARD_COLS || y < 0 || y >= BOARD_ROWS || state.board[y]![x] !== null;
  };
  // Clockwise from top-left, so the pointed side is `rotation` and the next one.
  const corners = [blocked(0, 0), blocked(2, 0), blocked(2, 2), blocked(0, 2)];
  if (corners.filter(Boolean).length < 3) return 'none';
  const front = corners[active.rotation]! && corners[(active.rotation + 1) % 4]!;
  return front || state.spinKick === 4 ? 'full' : 'mini';
}

/** Y of the active piece's bounding box if hard-dropped now (ghost piece). */
export function getGhostY(state: GameState): number | null {
  if (state.active === null) return null;
  let y = state.active.y;
  while (
    !collides(
      state.board,
      getPieceCells(state.active.type, state.active.rotation, state.active.x, y + 1),
    )
  ) {
    y += 1;
  }
  return y;
}

/** The 20 visible rows (buffer rows excluded), as a fresh nested array view copy. */
export function getVisibleBoard(state: GameState): Cell[][] {
  return state.board.slice(BUFFER_ROWS).map((row) => [...row]);
}

function ensureNext(state: GameState): void {
  const rng = { value: state.rngState };
  while (state.next.length < 7) {
    state.next.push(...nextBag(rng));
  }
  state.rngState = rng.value;
}

function resetPieceTimers(state: GameState): void {
  state.dropMs = 0;
  state.lockMs = 0;
  state.lockResets = 0;
  state.softDropping = false;
  state.spinKick = null;
}

function spawnPiece(state: GameState, type: PieceType, events: GameEvent[]): boolean {
  const pos = SPAWN_POSITION[type];
  const piece: ActivePiece = { type, rotation: 0, x: pos.x, y: pos.y };
  if (collides(state.board, getPieceCells(type, 0, pos.x, pos.y))) {
    state.active = null;
    state.gameOver = true;
    events.push({ type: 'gameOver', reason: 'spawnCollision' });
    return false;
  }
  state.active = piece;
  resetPieceTimers(state);
  events.push({ type: 'spawn', piece: type });
  return true;
}

function spawnNext(state: GameState, events: GameEvent[]): void {
  ensureNext(state);
  const type = state.next.shift()!;
  ensureNext(state);
  spawnPiece(state, type, events);
}

/** Successful grounded move/rotate: restart lock delay, up to the reset cap. */
function onSuccessfulShift(state: GameState): void {
  if (isGrounded(state) && state.lockResets < MAX_LOCK_RESETS) {
    state.lockMs = 0;
    state.lockResets += 1;
  }
}

function tryMove(state: GameState, dx: number, dy: number): boolean {
  if (state.active === null) return false;
  const { type, rotation, x, y } = state.active;
  if (collides(state.board, getPieceCells(type, rotation, x + dx, y + dy))) return false;
  state.active.x = x + dx;
  state.active.y = y + dy;
  state.spinKick = null;
  return true;
}

function rotate(state: GameState, direction: 1 | -1): boolean {
  const active = state.active;
  if (active === null) return false;
  if (active.type === 'O') return false; // Rotating O never changes its cells.
  const from = active.rotation;
  const to = (from + direction + 4) % 4;
  for (const [kick, [dx, dy]] of getKickOffsets(active.type, from, to).entries()) {
    if (!collides(state.board, getPieceCells(active.type, to, active.x + dx, active.y + dy))) {
      active.x += dx;
      active.y += dy;
      active.rotation = to;
      state.spinKick = kick;
      return true;
    }
  }
  return false;
}

function lockActivePiece(state: GameState, events: GameEvent[]): void {
  const active = state.active;
  if (active === null) return;
  const cells = getActiveCells(state);
  const spin = detectTSpin(state);
  for (const c of cells) {
    state.board[c.y]![c.x] = active.type;
  }
  state.piecesPlaced += 1;
  state.canHold = true;
  state.active = null;
  events.push({ type: 'lock', piece: active.type, cells });

  // Lock out: the whole piece locked inside the hidden buffer.
  if (cells.every((c) => c.y < BUFFER_ROWS)) {
    state.gameOver = true;
    events.push({ type: 'gameOver', reason: 'lockOut' });
    return;
  }

  const fullRows: number[] = [];
  state.board.forEach((row, y) => {
    if (row.every((cell) => cell !== null)) fullRows.push(y);
  });

  if (fullRows.length > 0) {
    const levelBefore = state.level;
    const difficult = fullRows.length === 4 || spin !== 'none';
    const backToBack = difficult && state.backToBack;
    const spinPoints =
      spin === 'none'
        ? undefined
        : ((SPIN_POINTS[spin] as readonly number[])[fullRows.length] ??
          SPIN_POINTS.full[fullRows.length]);
    let points = (spinPoints ?? LINE_POINTS[fullRows.length]!) * levelBefore;
    if (backToBack) points = Math.round(points * 1.5);

    state.comboStreak += 1;
    const comboBonus = state.comboStreak > 1 ? 50 * (state.comboStreak - 1) * levelBefore : 0;

    const remaining = state.board.filter((_, y) => !fullRows.includes(y));
    while (remaining.length < BOARD_ROWS) remaining.unshift(emptyRow());
    state.board = remaining;

    state.lines += fullRows.length;
    state.score += points + comboBonus;
    state.backToBack = difficult;
    events.push({
      type: 'lineClear',
      lines: fullRows.length,
      points,
      comboBonus,
      backToBack,
      ...(spin === 'none' ? {} : { spin }),
    });

    const newLevel = levelForLines(state.lines);
    if (newLevel !== state.level) {
      state.level = newLevel;
      events.push({ type: 'levelUp', level: newLevel });
    }
  } else {
    state.comboStreak = 0;
    if (spin !== 'none') {
      // Scores, but neither builds nor breaks a back-to-back chain.
      const points = SPIN_POINTS[spin][0] * state.level;
      state.score += points;
      events.push({ type: 'tSpin', mini: spin === 'mini', points });
    }
  }

  applyQueuedGarbage(state, events);

  spawnNext(state, events);
}

/**
 * Insert queued garbage rows at the bottom (pushing the stack up), one row at
 * a time so each chunk keeps its own hole column. Runs at lock time, after
 * line clears and before the next piece spawns.
 */
function applyQueuedGarbage(state: GameState, events: GameEvent[]): void {
  while (state.garbageQueue.length > 0) {
    const chunk = state.garbageQueue.shift()!;
    for (let i = 0; i < chunk.rows; i += 1) {
      if (state.board[0]!.some((cell) => cell !== null)) {
        state.gameOver = true;
        events.push({ type: 'gameOver', reason: 'overflow' });
        return;
      }
      for (let y = 0; y < BOARD_ROWS - 1; y += 1) {
        state.board[y] = state.board[y + 1]!;
      }
      const row = emptyRow();
      for (let x = 0; x < BOARD_COLS; x += 1) row[x] = x === chunk.hole ? null : 'G';
      state.board[BOARD_ROWS - 1] = row;
    }
  }
}

/** Apply one discrete input action. Returns the events it produced. */
export function applyAction(state: GameState, action: GameAction): GameEvent[] {
  const events: GameEvent[] = [];
  if (state.gameOver || state.active === null) return events;

  switch (action) {
    case 'moveLeft':
      if (tryMove(state, -1, 0)) onSuccessfulShift(state);
      break;
    case 'moveRight':
      if (tryMove(state, 1, 0)) onSuccessfulShift(state);
      break;
    case 'rotateCw':
      if (rotate(state, 1)) onSuccessfulShift(state);
      break;
    case 'rotateCcw':
      if (rotate(state, -1)) onSuccessfulShift(state);
      break;
    case 'softDropOn':
      state.softDropping = true;
      break;
    case 'softDropOff':
      state.softDropping = false;
      break;
    case 'hardDrop': {
      let distance = 0;
      while (tryMove(state, 0, 1)) distance += 1;
      const points = distance * 2;
      state.score += points;
      events.push({ type: 'hardDrop', distance, points });
      lockActivePiece(state, events);
      break;
    }
    case 'hold': {
      if (!state.canHold) break;
      const current = state.active.type;
      if (state.hold === null) {
        state.hold = current;
        state.canHold = false;
        events.push({ type: 'hold', held: current });
        spawnNext(state, events);
      } else {
        const held = state.hold;
        state.hold = current;
        state.canHold = false;
        events.push({ type: 'hold', held: current });
        spawnPiece(state, held, events);
      }
      break;
    }
  }
  return events;
}

/**
 * Advance time by dtMs (gravity, soft drop, lock delay).
 * Invalid (non-finite or <= 0) deltas are ignored. Returns produced events.
 */
export function update(state: GameState, dtMs: number): GameEvent[] {
  const events: GameEvent[] = [];
  if (state.gameOver || state.active === null) return events;
  if (!Number.isFinite(dtMs) || dtMs <= 0) return events;

  let remaining = dtMs;
  while (remaining > 0 && state.active !== null && !state.gameOver) {
    if (isGrounded(state)) {
      state.lockMs += remaining;
      if (state.lockMs >= LOCK_DELAY_MS) {
        lockActivePiece(state, events);
      }
      break;
    }

    const msPerRow = gravityMsPerRow(state.level);
    const interval = state.softDropping ? msPerRow / state.softDropFactor : msPerRow;
    const needed = interval - state.dropMs;

    if (remaining < needed) {
      state.dropMs += remaining;
      remaining = 0;
    } else {
      remaining -= needed;
      state.dropMs = 0;
      if (tryMove(state, 0, 1)) {
        if (state.softDropping) state.score += 1;
        if (isGrounded(state)) {
          state.lockMs = 0;
          state.lockResets = 0;
        }
      } else {
        // Defensive: grounded check above should make this unreachable.
        state.lockMs = Math.max(state.lockMs, LOCK_DELAY_MS);
      }
    }
  }
  return events;
}

/** Create a fresh game from a seed. Identical seeds ⇒ identical piece sequences. */
export function createGame(seed: number): GameState {
  const state: GameState = {
    board: createBoard(),
    active: null,
    next: [],
    hold: null,
    canHold: true,
    score: 0,
    lines: 0,
    level: 1,
    piecesPlaced: 0,
    comboStreak: 0,
    backToBack: false,
    softDropping: false,
    softDropFactor: SOFT_DROP_FACTOR,
    spinKick: null,
    dropMs: 0,
    lockMs: 0,
    lockResets: 0,
    garbageQueue: [],
    gameOver: false,
    rngState: seed >>> 0,
  };
  spawnNext(state, []);
  return state;
}
