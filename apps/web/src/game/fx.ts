/**
 * Board "juice": particles, line-clear beams, lock pulses, hard-drop streaks,
 * stack-collapse easing and screen shake. Presentation only — it reads engine
 * events and a snapshot of the board from *before* they were applied, and never
 * feeds anything back into game state or timing.
 *
 * Everything is expressed in cell units, so it scales with the canvas. Time is
 * injected (`nowMs`) and randomness is injectable, which keeps it unit-testable.
 */
import {
  BOARD_COLS,
  BOARD_ROWS,
  BUFFER_ROWS,
  type Cell,
  type GameEvent,
  type PieceType,
} from '@tetris/engine';

import { cellColors } from './render.js';

export type BoardRows = readonly (readonly Cell[])[];

/** Reusable copy of the board, so taking a per-frame snapshot allocates nothing. */
export class BoardSnapshot {
  readonly rows: Cell[][] = Array.from({ length: BOARD_ROWS }, () =>
    new Array<Cell>(BOARD_COLS).fill(null),
  );

  copyFrom(board: BoardRows): void {
    for (let y = 0; y < BOARD_ROWS; y += 1) {
      const src = board[y];
      const dst = this.rows[y]!;
      for (let x = 0; x < BOARD_COLS; x += 1) dst[x] = src?.[x] ?? null;
    }
  }
}

/**
 * Internal row indexes that were full once the locked cells were added to the
 * pre-lock board — i.e. the rows a lineClear event removed. Pure.
 */
export function clearedRowsFor(
  before: BoardRows,
  lockedCells: readonly { x: number; y: number }[],
): number[] {
  const rows = new Set(lockedCells.map((c) => c.y));
  const cleared: number[] = [];
  for (const y of [...rows].sort((a, b) => a - b)) {
    const row = before[y];
    if (row === undefined) continue;
    let full = true;
    for (let x = 0; x < BOARD_COLS && full; x += 1) {
      const filledByPiece = lockedCells.some((c) => c.x === x && c.y === y);
      if (row[x] === null && !filledByPiece) full = false;
    }
    if (full) cleared.push(y);
  }
  return cleared;
}

/**
 * For every internal row *after* a clear, how many rows its content fell by.
 * Used to start the surviving rows visually higher and ease them down.
 */
export function collapseShifts(cleared: readonly number[]): number[] {
  const gone = new Set(cleared);
  const shifts = new Array<number>(BOARD_ROWS).fill(0);
  let write = BOARD_ROWS - 1;
  for (let read = BOARD_ROWS - 1; read >= 0; read -= 1) {
    if (gone.has(read)) continue;
    shifts[write] = write - read;
    write -= 1;
  }
  return shifts;
}

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  gravity: number;
  born: number;
  life: number;
  size: number;
  color: string;
}

interface RowBeam {
  row: number; // visible row
  born: number;
  life: number;
  color: string;
  strong: boolean;
}

interface LockPulse {
  cells: { x: number; y: number }[]; // visible coords
  born: number;
}

interface Streak {
  col: number;
  from: number; // visible row (may be < 0)
  to: number;
  born: number;
  color: string;
}

interface Collapse {
  shifts: number[];
  born: number;
}

const MAX_PARTICLES = 260;
const LOCK_PULSE_MS = 150;
const STREAK_MS = 200;
const COLLAPSE_MS = 150;
const SHAKE_MS = 180;

export interface BoardFxOptions {
  rng?: () => number;
  /** Disable all motion (prefers-reduced-motion). Beams/pulses still no-op. */
  enabled?: boolean;
}

export class BoardFx {
  enabled: boolean;
  readonly #rng: () => number;
  #particles: Particle[] = [];
  #beams: RowBeam[] = [];
  #pulses: LockPulse[] = [];
  #streaks: Streak[] = [];
  #collapse: Collapse | null = null;
  #shakeAmp = 0;
  #shakeAt = 0;

  constructor(options: BoardFxOptions = {}) {
    this.#rng = options.rng ?? Math.random;
    this.enabled = options.enabled ?? true;
  }

  reset(): void {
    this.#particles = [];
    this.#beams = [];
    this.#pulses = [];
    this.#streaks = [];
    this.#collapse = null;
    this.#shakeAmp = 0;
  }

  /** True while anything is animating (lets callers skip work when idle). */
  get active(): boolean {
    return (
      this.#particles.length > 0 ||
      this.#beams.length > 0 ||
      this.#pulses.length > 0 ||
      this.#streaks.length > 0 ||
      this.#collapse !== null
    );
  }

  /**
   * Turn a batch of engine events into effects. `before` is the board as it
   * was *before* those events were applied (see BoardSnapshot).
   */
  onEvents(events: readonly GameEvent[], before: BoardRows, nowMs: number): void {
    if (!this.enabled) return;
    let dropDistance = 0;
    let lockCells: { x: number; y: number }[] = [];
    let lockType: PieceType = 'I';

    for (const event of events) {
      if (event.type === 'hardDrop') {
        dropDistance = event.distance;
      } else if (event.type === 'lock') {
        lockCells = event.cells;
        lockType = event.piece;
        this.#onLock(event.cells, event.piece, dropDistance, nowMs);
        dropDistance = 0;
      } else if (event.type === 'lineClear') {
        this.#onLineClear(event.lines, lockCells, lockType, before, nowMs);
      }
    }
  }

  #onLock(
    cells: readonly { x: number; y: number }[],
    piece: PieceType,
    distance: number,
    nowMs: number,
  ): void {
    const visible = cells
      .filter((c) => c.y >= BUFFER_ROWS)
      .map((c) => ({ x: c.x, y: c.y - BUFFER_ROWS }));
    if (visible.length === 0) return;
    this.#pulses.push({ cells: visible, born: nowMs });
    if (this.#pulses.length > 4) this.#pulses.shift();

    if (distance >= 1) {
      const colors = cellColors(piece);
      const tops = new Map<number, number>();
      const bottoms = new Map<number, number>();
      for (const c of visible) {
        tops.set(c.x, Math.min(tops.get(c.x) ?? c.y, c.y));
        bottoms.set(c.x, Math.max(bottoms.get(c.x) ?? c.y, c.y));
      }
      if (distance >= 2) {
        for (const [col, top] of tops) {
          this.#streaks.push({
            col,
            from: top - distance - 1,
            to: top,
            born: nowMs,
            color: colors.light,
          });
        }
        if (this.#streaks.length > 12) this.#streaks.splice(0, this.#streaks.length - 12);
      }
      // Dust kicked up where the piece lands.
      const dust = Math.min(14, 4 + Math.floor(distance / 2));
      const cols = [...bottoms.entries()];
      for (let i = 0; i < dust; i += 1) {
        const pick = Math.min(cols.length - 1, Math.floor(this.#rng() * cols.length));
        const [col, bottom] = cols[pick]!;
        const dir = this.#rng() < 0.5 ? -1 : 1;
        this.#spawn({
          x: col + 0.5 + (this.#rng() - 0.5) * 0.8,
          y: bottom + 1,
          vx: dir * (1.5 + this.#rng() * 4),
          vy: -(1 + this.#rng() * 3),
          gravity: 14,
          life: 260 + this.#rng() * 160,
          size: 0.08 + this.#rng() * 0.09,
          color: this.#rng() < 0.5 ? colors.light : '#e9e7f2',
          born: nowMs,
        });
      }
      this.#kick(Math.min(1, distance / 14) * 3.2, nowMs);
    }
  }

  #onLineClear(
    lines: number,
    lockCells: readonly { x: number; y: number }[],
    lockType: PieceType,
    before: BoardRows,
    nowMs: number,
  ): void {
    const cleared = clearedRowsFor(before, lockCells);
    const strong = lines >= 4;
    const perCell = lines >= 4 ? 4 : lines >= 3 ? 3 : 2;

    for (const row of cleared) {
      const visibleRow = row - BUFFER_ROWS;
      if (visibleRow < 0) continue;
      this.#beams.push({
        row: visibleRow,
        born: nowMs,
        life: strong ? 420 : 320,
        color: strong ? '#ff5cf0' : '#4ff5f0',
        strong,
      });
      for (let x = 0; x < BOARD_COLS; x += 1) {
        const settled = before[row]?.[x] ?? null;
        const type = settled ?? lockType;
        const colors = cellColors(type);
        for (let i = 0; i < perCell; i += 1) {
          // Burst outward from the board's centre line, biased upward.
          const fromCenter = (x + 0.5 - BOARD_COLS / 2) / (BOARD_COLS / 2);
          this.#spawn({
            x: x + 0.5 + (this.#rng() - 0.5) * 0.6,
            y: visibleRow + 0.5 + (this.#rng() - 0.5) * 0.6,
            vx: fromCenter * (2 + this.#rng() * 5) + (this.#rng() - 0.5) * 3,
            vy: -(2 + this.#rng() * (strong ? 11 : 7)),
            gravity: 26,
            life: 480 + this.#rng() * (strong ? 520 : 320),
            size: 0.1 + this.#rng() * 0.14,
            color: this.#rng() < 0.55 ? colors.base : colors.light,
            born: nowMs,
          });
        }
      }
    }
    if (this.#beams.length > 8) this.#beams.splice(0, this.#beams.length - 8);

    if (cleared.length > 0) {
      this.#collapse = { shifts: collapseShifts(cleared), born: nowMs };
    }
    this.#kick([0, 1.2, 2.4, 3.6, 6][Math.min(lines, 4)] ?? 0, nowMs);
  }

  #spawn(p: Particle): void {
    this.#particles.push(p);
    if (this.#particles.length > MAX_PARTICLES) {
      this.#particles.splice(0, this.#particles.length - MAX_PARTICLES);
    }
  }

  #kick(amplitudePx: number, nowMs: number): void {
    if (amplitudePx <= 0) return;
    // Never let a small shake cut short a bigger one that is still ringing.
    const current = this.#shakeAmp * Math.max(0, 1 - (nowMs - this.#shakeAt) / SHAKE_MS);
    if (amplitudePx >= current) {
      this.#shakeAmp = amplitudePx;
      this.#shakeAt = nowMs;
    }
  }

  /** Extra per-row offset (in cells, ≤ 0) that eases a collapsing stack down. */
  rowOffset(internalRow: number, nowMs: number): number {
    const c = this.#collapse;
    if (c === null) return 0;
    const t = (nowMs - c.born) / COLLAPSE_MS;
    if (t >= 1) {
      this.#collapse = null;
      return 0;
    }
    const shift = c.shifts[internalRow] ?? 0;
    if (shift === 0) return 0;
    const eased = 1 - (1 - t) ** 3;
    return -shift * (1 - eased);
  }

  /** Current screen-shake offset in CSS pixels. */
  shake(nowMs: number): { x: number; y: number } {
    const t = (nowMs - this.#shakeAt) / SHAKE_MS;
    if (!this.enabled || this.#shakeAmp <= 0 || t >= 1) return { x: 0, y: 0 };
    const amp = this.#shakeAmp * (1 - t);
    return { x: (this.#rng() * 2 - 1) * amp, y: (this.#rng() * 2 - 1) * amp };
  }

  /** Draw all effects over an already-rendered board. */
  draw(ctx: CanvasRenderingContext2D, nowMs: number): void {
    if (!this.enabled || !this.active) return;
    const cell = ctx.canvas.width / BOARD_COLS;
    const width = ctx.canvas.width;
    ctx.save();

    // Hard-drop streaks: stepped bands that brighten toward the landing spot.
    this.#streaks = this.#streaks.filter((s) => nowMs - s.born < STREAK_MS);
    for (const s of this.#streaks) {
      const fade = 1 - (nowMs - s.born) / STREAK_MS;
      const bands = 6;
      const span = s.to - s.from;
      ctx.fillStyle = s.color;
      for (let i = 0; i < bands; i += 1) {
        ctx.globalAlpha = ((i + 1) / bands) * 0.32 * fade;
        const y0 = (s.from + (span * i) / bands) * cell;
        ctx.fillRect(s.col * cell + cell * 0.2, y0, cell * 0.6, (span / bands) * cell + 1);
      }
    }

    // Lock pulse: the piece flashes white as it seats.
    this.#pulses = this.#pulses.filter((p) => nowMs - p.born < LOCK_PULSE_MS);
    ctx.fillStyle = '#ffffff';
    for (const p of this.#pulses) {
      ctx.globalAlpha = (1 - (nowMs - p.born) / LOCK_PULSE_MS) * 0.6;
      for (const c of p.cells) ctx.fillRect(c.x * cell, c.y * cell, cell, cell);
    }

    // Line-clear beams: a bright bar that wipes out from the centre then fades.
    this.#beams = this.#beams.filter((b) => nowMs - b.born < b.life);
    for (const b of this.#beams) {
      const t = (nowMs - b.born) / b.life;
      const reveal = Math.min(1, t / 0.22);
      const eased = 1 - (1 - reveal) ** 3;
      const w = width * eased;
      const fade = (1 - t) ** 2;
      const h = cell * (b.strong ? 0.9 : 0.8) * (1 - t * 0.45);
      const cy = (b.row + 0.5) * cell;
      ctx.fillStyle = b.color;
      ctx.globalAlpha = fade * (b.strong ? 0.3 : 0.38);
      ctx.fillRect((width - w) / 2, cy - h * 0.7, w, h * 1.4);
      ctx.fillStyle = '#ffffff';
      ctx.globalAlpha = fade * 0.92;
      ctx.fillRect((width - w) / 2, cy - h * 0.4, w, h * 0.8);
    }

    // Particles: crisp squares (no blur) with ballistic motion.
    const alive: Particle[] = [];
    for (const p of this.#particles) {
      const age = nowMs - p.born;
      if (age >= p.life) continue;
      alive.push(p);
      const s = age / 1000;
      const x = p.x + p.vx * s;
      const y = p.y + p.vy * s + 0.5 * p.gravity * s * s;
      const t = age / p.life;
      ctx.globalAlpha = 1 - t * t;
      ctx.fillStyle = p.color;
      const size = Math.max(2, p.size * cell * (1 - t * 0.4));
      ctx.fillRect(Math.round(x * cell - size / 2), Math.round(y * cell - size / 2), size, size);
    }
    this.#particles = alive;

    ctx.restore();
  }
}
