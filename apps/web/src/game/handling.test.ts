import { describe, expect, it, vi } from 'vitest';

import { DEFAULT_HANDLING, HANDLING_KEY, loadHandling, saveHandling } from './handling.js';
import { GameSession } from './session.js';

function memory(initial?: string): Pick<Storage, 'getItem' | 'setItem'> {
  const map = new Map<string, string>();
  if (initial !== undefined) map.set(HANDLING_KEY, initial);
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => void map.set(key, value),
  };
}

describe('handling preferences', () => {
  it('round-trips saved values', () => {
    const storage = memory();
    saveHandling({ dasMs: 90, arrMs: 0, softDropFactor: 40 }, storage);
    expect(loadHandling(storage)).toEqual({ dasMs: 90, arrMs: 0, softDropFactor: 40 });
  });

  it('repairs missing, out-of-range and corrupt data', () => {
    expect(loadHandling(memory('{"dasMs":9999,"softDropFactor":7}'))).toEqual({
      ...DEFAULT_HANDLING,
      dasMs: 300,
    });
    expect(loadHandling(memory('not json'))).toEqual(DEFAULT_HANDLING);
  });

  it('slides straight to the wall at 0ms repeat, and stops acting there', () => {
    const onAction = vi.fn();
    const session = new GameSession({ seedFactory: () => 1, onAction });
    session.setHandling({ dasMs: 100, arrMs: 0, softDropFactor: 40 });
    session.start(0);
    session.tick(0);
    session.keyDown('ArrowLeft', 0);
    session.tick(101);
    const x = session.state.active!.x;
    const moves = onAction.mock.calls.length;
    session.tick(117);
    expect([session.state.active!.x, onAction.mock.calls.length]).toEqual([x, moves]);
    expect(moves).toBeLessThanOrEqual(5);
    expect(session.state.softDropFactor).toBe(40);
  });
});
