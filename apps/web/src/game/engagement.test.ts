/** Pass checks for docs/ENGAGEMENT_PLAN.md (C2–C3). */
import { describe, expect, it } from 'vitest';

import { compareToBest, liveTarget } from './variants.js';

const run = (score: number, extra: Partial<Parameters<typeof compareToBest>[1]> = {}) => ({
  score,
  lines: 0,
  elapsedMs: 0,
  finished: true,
  ...extra,
});

describe('C2: results compare with the previous best', () => {
  it('states the real gap in points', () => {
    expect(compareToBest('marathon', run(700), { score: 1000 })).toBe(
      '300 points short of your best.',
    );
    expect(compareToBest('marathon', run(2204), { score: 1000 })).toBe(
      '1,204 points over your old best.',
    );
    expect(compareToBest('marathon', run(1000), { score: 1000 })).toBe('Tied your best score.');
    expect(compareToBest('ultra', run(50), undefined)).toBe('First score set. Now beat it.');
  });

  it('states the real gap in time or lines', () => {
    const best = { score: 0, timeMs: 90_000 };
    expect(compareToBest('sprint', run(0, { elapsedMs: 88_580 }), best)).toBe(
      '1.42s faster than your old best.',
    );
    expect(compareToBest('sprint', run(0, { elapsedMs: 90_380 }), best)).toBe(
      '0.38s slower than your best.',
    );
    expect(compareToBest('sprint', run(0, { finished: false, lines: 39 }), best)).toBe(
      '1 line from the finish.',
    );
    expect(compareToBest('ultra', run(9, { finished: false }), best)).toBe(
      'Last the full two minutes to set a score.',
    );
  });
});

describe('C3: the record being chased', () => {
  it('shows the distance, then the lead', () => {
    expect(liveTarget('marathon', 40, { score: 100 })).toBe('60 TO BEST');
    expect(liveTarget('ultra', 130, { score: 100 })).toBe('30 OVER BEST');
    expect(liveTarget('sprint', 0, { score: 0, timeMs: 61_500 })).toBe('BEST TIME 01:01.50');
    expect(liveTarget('marathon', 40, undefined)).toBeNull();
  });
});
