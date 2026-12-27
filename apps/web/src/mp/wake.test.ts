import { describe, expect, it, vi } from 'vitest';

import { normalizeServerUrl, waitForServer } from './wake.js';

const healthy = (): Response => new Response(JSON.stringify({ ok: true }), { status: 200 });

describe('normalizeServerUrl', () => {
  it('trims whitespace and trailing slashes', () => {
    expect(normalizeServerUrl(' https://api.example.com// ')).toBe('https://api.example.com');
  });

  it('treats an unset value as same-origin', () => {
    expect(normalizeServerUrl(undefined)).toBe('');
  });
});

describe('waitForServer', () => {
  it('retries through gateway errors and placeholder pages until healthy', async () => {
    const fetchFn = vi
      .fn<typeof fetch>()
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce(new Response('Bad gateway', { status: 502 }))
      .mockResolvedValueOnce(new Response('<html>waking up</html>', { status: 200 }))
      .mockResolvedValueOnce(healthy());

    await expect(waitForServer('https://api.test', { fetchFn, retryMs: 0 })).resolves.toBe('ready');
    expect(fetchFn).toHaveBeenCalledTimes(4);
    expect(fetchFn.mock.calls[0]?.[0]).toBe('https://api.test/healthz');
  });

  it('reports a timeout once the deadline passes', async () => {
    const fetchFn = vi.fn<typeof fetch>().mockRejectedValue(new TypeError('Failed to fetch'));

    await expect(
      waitForServer('https://api.test', { fetchFn, retryMs: 0, giveUpMs: 0 }),
    ).resolves.toBe('timeout');
  });

  it('stops when aborted', async () => {
    const abort = new AbortController();
    const fetchFn = vi.fn<typeof fetch>().mockImplementation(async () => {
      abort.abort();
      throw new DOMException('aborted', 'AbortError');
    });

    await expect(
      waitForServer('https://api.test', { fetchFn, retryMs: 0, signal: abort.signal }),
    ).resolves.toBe('aborted');
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });
});
