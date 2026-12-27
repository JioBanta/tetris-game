import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createApp } from './app.js';

describe('readiness endpoints', () => {
  const app = createApp();
  let base = '';

  beforeAll(async () => {
    await new Promise<void>((resolve) => app.httpServer.listen(0, resolve));
    const address = app.httpServer.address();
    if (address === null || typeof address === 'string') throw new Error('no port');
    base = `http://127.0.0.1:${address.port}`;
  });

  afterAll(async () => {
    await app.close();
  });

  // `/ready` is what browsers poll; `/healthz` is the host's health check.
  it.each(['/ready', '/healthz'])('%s answers ok and is readable cross-origin', async (path) => {
    const response = await fetch(`${base}${path}`);
    expect(response.status).toBe(200);
    expect(response.headers.get('access-control-allow-origin')).toBe('*');
    expect(((await response.json()) as { ok: boolean }).ok).toBe(true);
  });
});
