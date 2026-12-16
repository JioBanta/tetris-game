import { describe, expect, it } from 'vitest';

import { ENGINE_VERSION, getEngineInfo } from './index.js';

describe('@tetris/engine shell', () => {
  it('exports its version', () => {
    expect(ENGINE_VERSION).toBe('0.3.0');
  });

  it('reports engine info consistently', () => {
    expect(getEngineInfo()).toEqual({ version: ENGINE_VERSION });
  });
});
