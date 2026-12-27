import {
  BUFFER_ROWS,
  getActiveCells,
  getGhostY,
  ROTATIONS,
  type GameState,
  type PieceType,
  type Vec,
} from '@tetris/engine';

/** CGA-era piece colors: the only saturated hues allowed on the cabinet. */
const COLORS: Record<PieceType, { base: string; light: string; dark: string }> = {
  I: { base: '#33e7e3', light: '#b5fffd', dark: '#0e8a88' },
  O: { base: '#ffd93d', light: '#fff3b0', dark: '#a07f00' },
  T: { base: '#e45cff', light: '#f7baff', dark: '#8d2aa3' },
  S: { base: '#4be04b', light: '#b4ffb4', dark: '#1f8a1f' },
  Z: { base: '#ff4d5e', light: '#ffb3ba', dark: '#a01a28' },
  J: { base: '#5b8cff', light: '#b8cbff', dark: '#2646a8' },
  L: { base: '#ff9733', light: '#ffd3a3', dark: '#a85a10' },
};

const BOARD_BG = '#0a0c16';
const GRID_LINE = 'rgba(167, 169, 196, 0.08)';
const GARBAGE_COLOR = { base: '#5a5d78', light: '#9a9db8', dark: '#2c2e40' };

function colorsFor(type: PieceType | 'G'): { base: string; light: string; dark: string } {
  return type === 'G' ? GARBAGE_COLOR : COLORS[type];
}

/** Palette for a settled/active cell type (shared with the FX layer). */
export function cellColors(type: PieceType | 'G'): { base: string; light: string; dark: string } {
  return colorsFor(type);
}

/** Square block with hard bevel highlights — 8-bit shading, no anti-aliasing tricks. */
function drawCell(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  cell: number,
  type: PieceType | 'G',
  ghost = false,
): void {
  const color = colorsFor(type);
  const px = Math.round(x * cell);
  const py = Math.round(y * cell);
  const gap = Math.max(1, Math.round(cell * 0.05));
  const lip = Math.max(2, Math.round(cell * 0.14));

  if (ghost) {
    const inset = gap + Math.round(cell * 0.08);
    const inner = cell - inset * 2;
    ctx.fillStyle = color.base;
    ctx.globalAlpha = 0.1;
    ctx.fillRect(px + inset, py + inset, inner, inner);
    ctx.strokeStyle = color.base;
    ctx.globalAlpha = 0.55;
    ctx.lineWidth = Math.max(2, Math.round(cell * 0.05));
    ctx.strokeRect(px + inset, py + inset, inner, inner);
    ctx.globalAlpha = 1;
    return;
  }

  const size = cell - gap;
  ctx.fillStyle = color.base;
  ctx.fillRect(px + gap, py + gap, size, size);
  ctx.fillStyle = color.light;
  ctx.fillRect(px + gap, py + gap, size, lip);
  ctx.fillRect(px + gap, py + gap, lip, size);
  ctx.fillStyle = color.dark;
  ctx.fillRect(px + gap, py + cell - gap - lip, size, lip);
  ctx.fillRect(px + cell - gap - lip, py + gap, lip, size);
  // One-pixel-style specular glint on the top-left bevel.
  const glint = Math.max(2, Math.round(cell * 0.1));
  ctx.fillStyle = 'rgba(255, 255, 255, 0.55)';
  ctx.fillRect(px + gap + lip, py + gap + lip, glint, glint);
}

export interface DrawBoardOptions {
  /**
   * Extra vertical offset (in cells, ≤ 0) for a settled internal row — lets the
   * FX layer ease a collapsing stack down without touching game state.
   */
  rowOffset?: (internalRow: number) => number;
}

/** Draw the main board: settled stack, ghost, and active piece. Pure view of engine state. */
export function drawBoard(
  ctx: CanvasRenderingContext2D,
  state: GameState,
  options: DrawBoardOptions = {},
): void {
  const width = ctx.canvas.width;
  const height = ctx.canvas.height;
  const cell = width / 10;

  ctx.fillStyle = BOARD_BG;
  ctx.fillRect(0, 0, width, height);
  // Soft floor glow so the well reads as lit from below.
  const floor = ctx.createLinearGradient(0, height * 0.55, 0, height);
  floor.addColorStop(0, 'rgba(79, 245, 240, 0)');
  floor.addColorStop(1, 'rgba(79, 245, 240, 0.07)');
  ctx.fillStyle = floor;
  ctx.fillRect(0, height * 0.55, width, height * 0.45);

  // Phosphor-grid
  ctx.strokeStyle = GRID_LINE;
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let x = 1; x < 10; x += 1) {
    ctx.moveTo(x * cell + 0.5, 0);
    ctx.lineTo(x * cell + 0.5, height);
  }
  for (let y = 1; y < 20; y += 1) {
    ctx.moveTo(0, y * cell + 0.5);
    ctx.lineTo(width, y * cell + 0.5);
  }
  ctx.stroke();

  // Settled cells (visible rows only)
  const rowOffset = options.rowOffset;
  state.board.forEach((row, y) => {
    if (y < BUFFER_ROWS) return;
    const dy = rowOffset === undefined ? 0 : rowOffset(y);
    row.forEach((value, x) => {
      if (value !== null) drawCell(ctx, x, y - BUFFER_ROWS + dy, cell, value);
    });
  });

  const active = state.active;
  if (active !== null) {
    const ghostY = getGhostY(state);
    if (ghostY !== null && ghostY !== active.y) {
      for (const c of getPieceCellsAt(active.type, active.rotation, active.x, ghostY)) {
        if (c.y >= BUFFER_ROWS) drawCell(ctx, c.x, c.y - BUFFER_ROWS, cell, active.type, true);
      }
    }
    // The falling piece carries a faint glow so it pops against the stack.
    ctx.shadowColor = COLORS[active.type].base;
    ctx.shadowBlur = cell * 0.4;
    for (const c of getActiveCells(state)) {
      if (c.y >= BUFFER_ROWS) drawCell(ctx, c.x, c.y - BUFFER_ROWS, cell, active.type);
    }
    ctx.shadowBlur = 0;
    ctx.shadowColor = 'transparent';
  }
}

function getPieceCellsAt(type: PieceType, rotation: number, x: number, y: number): Vec[] {
  return ROTATIONS[type][rotation]!.map((c) => ({ x: c.x + x, y: c.y + y }));
}

/** Draw one piece preview (hold/next) centered in a sub-rectangle. */
export function drawPreview(
  ctx: CanvasRenderingContext2D,
  type: PieceType | null,
  rect: { x: number; y: number; w: number; h: number },
  dimmed = false,
): void {
  if (type === null) return;
  const cells = ROTATIONS[type][0]!;
  const xs = cells.map((c) => c.x);
  const ys = cells.map((c) => c.y);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  const cellW = maxX - minX + 1;
  const cellH = maxY - minY + 1;
  const cell = Math.min(rect.w / (cellW + 0.8), rect.h / (cellH + 0.8));
  const originX = rect.x + (rect.w - cellW * cell) / 2 - minX * cell;
  const originY = rect.y + (rect.h - cellH * cell) / 2 - minY * cell;

  ctx.save();
  if (dimmed) ctx.globalAlpha = 0.3;
  for (const c of cells) {
    const color = COLORS[type];
    const px = originX + c.x * cell;
    const py = originY + c.y * cell;
    const gap = Math.max(1, Math.round(cell * 0.07));
    const lip = Math.max(2, Math.round(cell * 0.16));
    ctx.fillStyle = color.base;
    ctx.fillRect(px + gap, py + gap, cell - gap * 2, cell - gap * 2);
    ctx.fillStyle = color.light;
    ctx.fillRect(px + gap, py + gap, cell - gap * 2, lip);
    ctx.fillStyle = color.dark;
    ctx.fillRect(px + gap, py + cell - gap - lip, cell - gap * 2, lip);
  }
  ctx.restore();
}

function colorFor(cell: string): { base: string; light: string; dark: string } | null {
  if (cell === '.') return null;
  if (cell === 'G') return GARBAGE_COLOR;
  return COLORS[cell as PieceType] ?? null;
}

/**
 * Compact board renderer for the opponent view: settled rows arrive from the
 * server as strings ('.', piece letters, 'G') plus visible active cells.
 */
export function drawMiniBoard(
  ctx: CanvasRenderingContext2D,
  board: readonly string[],
  activeCells: readonly { x: number; y: number }[] | null,
  activeType: PieceType | null = null,
): void {
  const width = ctx.canvas.width;
  const height = ctx.canvas.height;
  const cols = board[0]?.length ?? 10;
  const cell = Math.min(width / cols, height / board.length);

  ctx.fillStyle = BOARD_BG;
  ctx.fillRect(0, 0, width, height);
  ctx.strokeStyle = GRID_LINE;
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let x = 1; x < cols; x += 1) {
    ctx.moveTo(x * cell + 0.5, 0);
    ctx.lineTo(x * cell + 0.5, height);
  }
  for (let y = 1; y < board.length; y += 1) {
    ctx.moveTo(0, y * cell + 0.5);
    ctx.lineTo(width, y * cell + 0.5);
  }
  ctx.stroke();

  const paint = (px: number, py: number, type: PieceType | 'G'): void => {
    const color = type === 'G' ? GARBAGE_COLOR : COLORS[type];
    const gap = Math.max(1, Math.round(cell * 0.05));
    const lip = Math.max(1, Math.round(cell * 0.16));
    ctx.fillStyle = color.base;
    ctx.fillRect(px + gap, py + gap, cell - gap * 2, cell - gap * 2);
    ctx.fillStyle = color.light;
    ctx.fillRect(px + gap, py + gap, cell - gap * 2, lip);
    ctx.fillStyle = color.dark;
    ctx.fillRect(px + gap, py + cell - gap - lip, cell - gap * 2, lip);
  };

  board.forEach((row, y) => {
    for (let x = 0; x < row.length; x += 1) {
      const color = colorFor(row[x] ?? '.');
      if (color !== null) paint(x * cell, y * cell, row[x] === 'G' ? 'G' : (row[x] as PieceType));
    }
  });

  if (activeCells !== null && activeType !== null) {
    const color = COLORS[activeType];
    const gap = Math.max(1, Math.round(cell * 0.05));
    const lip = Math.max(1, Math.round(cell * 0.16));
    for (const c of activeCells) {
      if (c.y < 0 || c.y >= board.length || c.x < 0 || c.x >= cols) continue;
      const px = c.x * cell;
      const py = c.y * cell;
      ctx.fillStyle = color.base;
      ctx.fillRect(px + gap, py + gap, cell - gap * 2, cell - gap * 2);
      ctx.fillStyle = color.light;
      ctx.fillRect(px + gap, py + gap, cell - gap * 2, lip);
      ctx.fillStyle = color.dark;
      ctx.fillRect(px + gap, py + cell - gap - lip, cell - gap * 2, lip);
    }
  }
}
