import { describe, expect, it } from 'vitest';

import type { GameEvent } from '@tetris/engine';

import { CUE_TTL_MS, FeedbackQueue, cuesFromEvents } from './feedback.js';

describe('cuesFromEvents (presentation text only)', () => {
  it('names line clears with their points and tones', () => {
    const single: GameEvent = {
      type: 'lineClear',
      lines: 1,
      points: 100,
      comboBonus: 0,
      backToBack: false,
    };
    expect(cuesFromEvents([single])).toEqual([{ text: 'SINGLE +100', tone: 'yellow' }]);

    const tetris: GameEvent = {
      type: 'lineClear',
      lines: 4,
      points: 1200,
      comboBonus: 50,
      backToBack: true,
    };
    expect(cuesFromEvents([tetris])).toEqual([
      { text: 'B2B TETRIS +1200 · COMBO +50', tone: 'magenta' },
    ]);
  });

  it('announces level ups and ignores unrelated events', () => {
    const events: GameEvent[] = [
      { type: 'spawn', piece: 'T' },
      { type: 'hardDrop', distance: 10, points: 20 },
      { type: 'levelUp', level: 3 },
    ];
    expect(cuesFromEvents(events)).toEqual([{ text: 'LEVEL 3', tone: 'cyan' }]);
  });
});

describe('FeedbackQueue', () => {
  it('shows the oldest cue until its TTL expires, then the next', () => {
    const queue = new FeedbackQueue();
    queue.push({ text: 'SINGLE +100', tone: 'yellow' }, 0);
    queue.push({ text: 'LEVEL 2', tone: 'cyan' }, 100);
    expect(queue.current(0)?.text).toBe('SINGLE +100');
    expect(queue.current(CUE_TTL_MS)?.text).toBe('SINGLE +100');
    expect(queue.current(CUE_TTL_MS + 1)?.text).toBe('LEVEL 2');
    expect(queue.current(100 + CUE_TTL_MS + 1)).toBeNull();
  });

  it('caps the queue at three cues (oldest dropped)', () => {
    const queue = new FeedbackQueue();
    for (let i = 0; i < 5; i += 1) queue.push({ text: `C${i}`, tone: 'paper' }, i);
    expect(queue.current(0)?.text).toBe('C2');
  });

  it('clear() empties pending cues', () => {
    const queue = new FeedbackQueue();
    queue.push({ text: 'X', tone: 'paper' }, 0);
    queue.clear();
    expect(queue.current(0)).toBeNull();
  });
});
