import { describe, expect, it } from 'vitest';

import { GameSession } from './session.js';
import { formatClock, goalStatus, SPRINT_LINES, ULTRA_MS, type RunVariant } from './variants.js';

function startRun(variant: RunVariant, onGameOver = (): void => {}): GameSession {
  const session = new GameSession({ seedFactory: () => 1, onGameOver });
  session.select(variant);
  session.start(0);
  return session;
}

describe('goalStatus', () => {
  it('tracks progress toward the next level in marathon', () => {
    expect(goalStatus('marathon', { lines: 23, level: 3, elapsedMs: 0 })).toMatchObject({
      label: 'LEVEL 3',
      value: '3/10',
      progress: 0.3,
    });
  });

  it('counts down the remaining sprint lines', () => {
    expect(goalStatus('sprint', { lines: 30, level: 4, elapsedMs: 61_250 })).toMatchObject({
      label: '10 LINES LEFT',
      value: '01:01.25',
      progress: 0.75,
    });
  });

  it('flags the last seconds of ultra', () => {
    const run = { lines: 0, level: 1, elapsedMs: ULTRA_MS - 9_500 };
    expect(goalStatus('ultra', run)).toMatchObject({ value: '00:10', urgent: true });
  });

  it('formats a plain clock', () => {
    expect(formatClock(125_999)).toBe('02:05');
  });
});

describe('run variants', () => {
  it('ends a sprint once forty lines are cleared', () => {
    let ended = 0;
    const session = startRun('sprint', () => (ended += 1));
    session.state.lines = SPRINT_LINES;
    session.tick(16);
    session.tick(32);
    expect([session.phase, session.outcome, ended]).toEqual(['gameover', 'goal', 1]);
  });

  it('ends ultra on the two-minute mark without overshooting', () => {
    const session = startRun('ultra');
    session.elapsedMs = ULTRA_MS - 5;
    session.tick(100);
    expect([session.phase, session.outcome, session.elapsedMs]).toEqual([
      'gameover',
      'timeup',
      ULTRA_MS,
    ]);
  });

  it('never ends marathon on lines or time', () => {
    const session = startRun('marathon');
    session.state.lines = SPRINT_LINES;
    session.elapsedMs = ULTRA_MS;
    session.tick(16);
    expect([session.phase, session.outcome]).toEqual(['playing', null]);
  });

  it('only changes variant between runs, and can quit back to the menu', () => {
    const session = startRun('sprint');
    session.select('ultra');
    expect(session.variant).toBe('sprint');
    session.quit();
    session.select('ultra');
    expect([session.phase, session.variant]).toEqual(['idle', 'ultra']);
  });
});
