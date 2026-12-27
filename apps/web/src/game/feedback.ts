import type { GameEvent } from '@tetris/engine';

export type CueTone = 'cyan' | 'magenta' | 'yellow' | 'paper';

export interface CueSpec {
  text: string;
  tone: CueTone;
}

export interface Cue extends CueSpec {
  id: number;
  at: number;
}

export const CUE_TTL_MS = 1200;
const MAX_QUEUED_CUES = 3;

const LINE_NAMES = ['', 'SINGLE', 'DOUBLE', 'TRIPLE', 'TETRIS'] as const;

/**
 * Presentation-only messages derived from engine events. Never feeds back into
 * game state: the engine remains the single source of truth for scoring.
 */
export function cuesFromEvents(
  events: readonly GameEvent[],
  { boardEmpty = false }: { boardEmpty?: boolean } = {},
): CueSpec[] {
  const cues: CueSpec[] = [];
  for (const event of events) {
    if (event.type === 'lineClear') {
      const lineName = LINE_NAMES[event.lines] ?? 'CLEAR';
      const name = event.spin
        ? `${event.spin === 'mini' ? 'MINI ' : ''}T-SPIN ${lineName}`
        : lineName;
      let text = `${event.backToBack ? 'B2B ' : ''}${name} +${event.points}`;
      if (event.comboBonus > 0) text += ` · COMBO +${event.comboBonus}`;
      const big = event.lines === 4 || event.backToBack || event.spin !== undefined;
      cues.push({ text, tone: big ? 'magenta' : 'yellow' });
      // Goes first: only the head of a same-instant batch is ever shown.
      if (boardEmpty) cues.unshift({ text: 'PERFECT CLEAR!', tone: 'cyan' });
    } else if (event.type === 'tSpin') {
      cues.push({ text: `${event.mini ? 'MINI ' : ''}T-SPIN +${event.points}`, tone: 'magenta' });
    } else if (event.type === 'levelUp') {
      cues.push({ text: `LEVEL ${event.level}`, tone: 'cyan' });
    }
  }
  return cues;
}

/** Small timestamped cue queue for floating in-board feedback text. */
export class FeedbackQueue {
  #items: Cue[] = [];
  #nextId = 1;

  push(spec: CueSpec, nowMs: number): void {
    this.#items.push({ ...spec, id: this.#nextId, at: nowMs });
    this.#nextId += 1;
    if (this.#items.length > MAX_QUEUED_CUES) this.#items.shift();
  }

  /** Oldest still-fresh cue, or null when nothing should be shown. */
  current(nowMs: number): Cue | null {
    while (this.#items.length > 0 && nowMs - this.#items[0]!.at > CUE_TTL_MS) this.#items.shift();
    return this.#items[0] ?? null;
  }

  clear(): void {
    this.#items = [];
  }
}
