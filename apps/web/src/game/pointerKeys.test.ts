import { describe, expect, it } from 'vitest';

import { PointerKeyMap } from './pointerKeys.js';

describe('PointerKeyMap (multi-touch key ownership)', () => {
  it('tracks several simultaneous pointers independently', () => {
    const map = new PointerKeyMap();
    expect(map.down(1, 'ArrowLeft')).toBe(true);
    expect(map.down(2, 'ArrowDown')).toBe(true);
    expect(map.down(3, 'ArrowUp')).toBe(true);
    expect(map.size).toBe(3);
    expect(map.up(2)).toBe('ArrowDown');
    expect(map.up(1)).toBe('ArrowLeft');
    expect(map.up(1)).toBeNull(); // already released
    expect(map.up(3)).toBe('ArrowUp');
    expect(map.size).toBe(0);
  });

  it('ignores a second down for the same pointer (keeps the original key)', () => {
    const map = new PointerKeyMap();
    expect(map.down(7, 'ArrowLeft')).toBe(true);
    expect(map.down(7, 'ArrowRight')).toBe(false);
    expect(map.up(7)).toBe('ArrowLeft');
  });

  it('releaseAll drops every pointer and returns their codes once', () => {
    const map = new PointerKeyMap();
    map.down(1, 'ArrowLeft');
    map.down(2, 'KeyC');
    expect(map.releaseAll().sort()).toEqual(['ArrowLeft', 'KeyC']);
    expect(map.size).toBe(0);
    expect(map.releaseAll()).toEqual([]);
    expect(map.up(1)).toBeNull();
  });
});
