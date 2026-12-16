import { describe, expect, it } from 'vitest';

import { KeyRepeat } from './keyRepeat.js';

function setup(das = 150, arr = 33) {
  const repeat = new KeyRepeat(das, arr);
  const repeats: string[] = [];
  const tick = (now: number, keepGoing = true): void => {
    repeat.tick(now, (dir) => {
      repeats.push(`${dir}@${now}`);
      return keepGoing;
    });
  };
  return { repeat, repeats, tick };
}

describe('KeyRepeat (shared DAS/ARR timing)', () => {
  it('first press activates immediately; repeats start after DAS then follow ARR', () => {
    const { repeat, repeats, tick } = setup();
    expect(repeat.press('left', 0)).toBe(true);
    expect(repeat.press('left', 10)).toBe(false); // already held
    tick(149);
    expect(repeats).toEqual([]);
    tick(150);
    expect(repeats).toEqual(['left@150']);
    tick(183);
    expect(repeats).toEqual(['left@150', 'left@183']);
    expect(repeat.activeDirection).toBe('left');
  });

  it('release stops repeats; release without holding is inert', () => {
    const { repeat, repeats, tick } = setup();
    repeat.press('right', 0);
    expect(repeat.release('left', 10)).toBeNull();
    tick(200);
    repeats.length = 0;
    repeat.release('right', 210);
    tick(1000);
    expect(repeats).toEqual([]);
    expect(repeat.activeDirection).toBeNull();
  });

  it('opposite direction takes over and release falls back to the held key', () => {
    const { repeat } = setup();
    repeat.press('left', 0);
    expect(repeat.press('right', 20)).toBe(true); // takeover
    expect(repeat.activeDirection).toBe('right');
    // releasing right while left is still held activates left with a fresh DAS
    expect(repeat.release('right', 30)).toBe('left');
    expect(repeat.activeDirection).toBe('left');
  });

  it('releasing a non-active direction keeps the active one', () => {
    const { repeat } = setup();
    repeat.press('left', 0);
    repeat.press('right', 10);
    expect(repeat.release('left', 20)).toBeNull();
    expect(repeat.activeDirection).toBe('right');
  });

  it('stops repeating early when onRepeat returns false and caps a burst at 20 steps', () => {
    const { repeat, repeats, tick } = setup(0, 10);
    repeat.press('left', 0);
    tick(10, false);
    expect(repeats).toHaveLength(1);
    repeats.length = 0;
    tick(10_000);
    expect(repeats.length).toBe(20);
  });

  it('clear() drops held state and active direction', () => {
    const { repeat, repeats, tick } = setup();
    repeat.press('left', 0);
    repeat.clear();
    tick(1000);
    expect(repeats).toEqual([]);
    expect(repeat.activeDirection).toBeNull();
  });
});
