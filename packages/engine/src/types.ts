/** Board geometry: 10-wide, 20 visible rows, plus a hidden buffer above. */
export const BOARD_COLS = 10;
export const VISIBLE_ROWS = 20;
export const BUFFER_ROWS = 4;
/** Total internal rows. Rows [0, BUFFER_ROWS) are the hidden buffer. */
export const BOARD_ROWS = VISIBLE_ROWS + BUFFER_ROWS;

export type PieceType = 'I' | 'O' | 'T' | 'S' | 'Z' | 'J' | 'L';

/** A settled cell: the piece it came from, a garbage block, or empty. */
export type Cell = PieceType | 'G' | null;

/** Queued garbage rows to be inserted at the next lock. */
export interface GarbageChunk {
  rows: number;
  /** Column kept empty in every inserted row. */
  hole: number;
}

export interface Vec {
  /** Column, 0 = left edge. */
  x: number;
  /** Row in internal coordinates (row 0 is the top of the buffer), y grows downward. */
  y: number;
}

export interface ActivePiece {
  type: PieceType;
  /** SRS rotation state, 0 (spawn) .. 3. */
  rotation: number;
  /** Top-left of the piece bounding box, in board coordinates. */
  x: number;
  y: number;
}

/**
 * Complete, plain-data game state. Fully serializable (no class instances,
 * functions, or DOM references) so the server can validate/replay and the
 * client can snapshot it. Engine functions mutate the passed state in place
 * and return events; identical seed + inputs always produce identical states.
 */
export interface GameState {
  /** BOARD_ROWS x BOARD_COLS settled cells (buffer rows included). */
  board: Cell[][];
  /** Currently falling piece, or null before spawn / after game over. */
  active: ActivePiece | null;
  /** Upcoming piece queue (always kept at least 7 long after creation). */
  next: PieceType[];
  /** Held piece type, or null if nothing held yet. */
  hold: PieceType | null;
  /** False after a hold until the next lock. */
  canHold: boolean;
  score: number;
  lines: number;
  level: number;
  piecesPlaced: number;
  /** Consecutive locks that each cleared at least one line. */
  comboStreak: number;
  /** True when the most recent line-clearing lock was difficult (Tetris or T-spin). */
  backToBack: boolean;
  /** True between SOFT_DROP_ON and SOFT_DROP_OFF actions. */
  softDropping: boolean;
  /** Soft drop falls this many times faster than gravity (a player preference). */
  softDropFactor: number;
  /**
   * Wall-kick test (0..4) used by the latest rotation, while that rotation is
   * still the piece's last successful movement; null otherwise. Drives T-spins.
   */
  spinKick: number | null;
  /** Milliseconds accumulated toward the next gravity step. */
  dropMs: number;
  /** Milliseconds the active piece has been grounded toward lock delay. */
  lockMs: number;
  /** Successful grounded move/rotate resets used for the active piece. */
  lockResets: number;
  /** Incoming garbage, inserted at the next lock (total rows capped). */
  garbageQueue: GarbageChunk[];
  gameOver: boolean;
  /** Internal mulberry32 PRNG state (part of the deterministic state). */
  rngState: number;
}

/**
 * Discrete engine inputs. Key-repeat policy (DAS/ARR) is NOT here — it belongs
 * to the presentation/input layer (Phase 3), which translates held keys into
 * repeated move actions. This keeps the engine frame- and device-independent.
 */
export type GameAction =
  | 'moveLeft'
  | 'moveRight'
  | 'rotateCw'
  | 'rotateCcw'
  | 'softDropOn'
  | 'softDropOff'
  | 'hardDrop'
  | 'hold';

export type GameEvent =
  | { type: 'spawn'; piece: PieceType }
  | { type: 'lock'; piece: PieceType; cells: Vec[] }
  | {
      type: 'lineClear';
      lines: number;
      points: number;
      comboBonus: number;
      backToBack: boolean;
      /** Present when the clear was made with a T-spin. */
      spin?: 'mini' | 'full';
    }
  /** A T-spin that cleared no lines. */
  | { type: 'tSpin'; mini: boolean; points: number }
  | { type: 'levelUp'; level: number }
  | { type: 'hardDrop'; distance: number; points: number }
  | { type: 'hold'; held: PieceType }
  | { type: 'gameOver'; reason: 'spawnCollision' | 'lockOut' | 'overflow' };
