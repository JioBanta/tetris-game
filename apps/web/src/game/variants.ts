/**
 * Solo run types. They differ only in when a run ends and how it is ranked, so
 * the engine is unaffected: GameSession applies the end condition.
 */
export type RunVariant = 'marathon' | 'sprint' | 'ultra';

export const SPRINT_LINES = 40;
export const ULTRA_MS = 120_000;
/** The engine raises the level every ten lines. */
const LINES_PER_LEVEL = 10;
const ULTRA_URGENT_MS = 10_000;

export const VARIANTS: readonly { id: RunVariant; name: string; detail: string }[] = [
  { id: 'marathon', name: 'Marathon', detail: 'Endless' },
  { id: 'sprint', name: 'Sprint', detail: '40 lines' },
  { id: 'ultra', name: 'Ultra', detail: '2 minutes' },
];

interface Best {
  score: number;
  timeMs?: number;
}

const count = (n: number, noun: string): string =>
  `${n.toLocaleString('en-US')} ${noun}${n === 1 ? '' : 's'}`;

/** One truthful sentence on how a finished run stands against the previous best. */
export function compareToBest(
  variant: RunVariant,
  run: { score: number; lines: number; elapsedMs: number; finished: boolean },
  best: Best | undefined,
): string {
  if (variant === 'sprint') {
    if (!run.finished) return `${count(SPRINT_LINES - run.lines, 'line')} from the finish.`;
    if (best?.timeMs === undefined) return 'First Sprint time set. Now beat it.';
    const seconds = ((best.timeMs - run.elapsedMs) / 1000).toFixed(2);
    if (Number(seconds) === 0) return 'Tied your best time.';
    return Number(seconds) > 0
      ? `${seconds}s faster than your old best.`
      : `${seconds.slice(1)}s slower than your best.`;
  }
  if (variant === 'ultra' && !run.finished) return 'Last the full two minutes to set a score.';
  if (best === undefined) return 'First score set. Now beat it.';
  const gap = run.score - best.score;
  if (gap === 0) return 'Tied your best score.';
  return gap > 0
    ? `${count(gap, 'point')} over your old best.`
    : `${count(-gap, 'point')} short of your best.`;
}

/** The record to chase during a run, or null when there is none yet. */
export function liveTarget(
  variant: RunVariant,
  score: number,
  best: Best | undefined,
): string | null {
  if (variant === 'sprint') {
    return best?.timeMs === undefined ? null : `BEST TIME ${formatClock(best.timeMs, true)}`;
  }
  if (best === undefined || best.score <= 0) return null;
  const gap = best.score - score;
  return gap >= 0
    ? `${gap.toLocaleString('en-US')} TO BEST`
    : `${(-gap).toLocaleString('en-US')} OVER BEST`;
}

/** mm:ss, or mm:ss.cc where hundredths decide a race. */
export function formatClock(ms: number, hundredths = false): string {
  const whole = Math.max(0, Math.floor(ms));
  const total = Math.floor(whole / 1000);
  const clock = `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
  if (!hundredths) return clock;
  return `${clock}.${String(Math.floor((whole % 1000) / 10)).padStart(2, '0')}`;
}

export interface GoalStatus {
  label: string;
  value: string;
  /** 0..1, how much of the bar is filled. */
  progress: number;
  urgent: boolean;
}

/** What the player is working toward right now. */
export function goalStatus(
  variant: RunVariant,
  run: { lines: number; level: number; elapsedMs: number },
): GoalStatus {
  if (variant === 'sprint') {
    const left = Math.max(0, SPRINT_LINES - run.lines);
    return {
      label: `${left} LINES LEFT`,
      value: formatClock(run.elapsedMs, true),
      progress: 1 - left / SPRINT_LINES,
      urgent: false,
    };
  }
  if (variant === 'ultra') {
    const left = Math.max(0, ULTRA_MS - run.elapsedMs);
    return {
      label: 'TIME LEFT',
      // Round up so the clock reads 00:00 only when the run is over.
      value: formatClock(Math.ceil(left / 1000) * 1000),
      progress: left / ULTRA_MS,
      urgent: left <= ULTRA_URGENT_MS,
    };
  }
  const intoLevel = run.lines % LINES_PER_LEVEL;
  return {
    label: `LEVEL ${run.level}`,
    value: `${intoLevel}/${LINES_PER_LEVEL}`,
    progress: intoLevel / LINES_PER_LEVEL,
    urgent: false,
  };
}
