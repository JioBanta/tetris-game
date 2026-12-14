import { describe, expect, it } from 'vitest';

import { ENGINE_VERSION, getEngineInfo } from './index.ts';

describe('@tetris/engine shell', () => {
  it('exports its version', () => {
    expect(ENGINE_VERSION).toBe('0.1.0');
  });

  it('reports engine info consistently', () => {
    expect(getEngineInfo()).toEqual({ version: ENGINE_VERSION });
  });
});
