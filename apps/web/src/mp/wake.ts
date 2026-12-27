/**
 * Cold-start handling for hosts that put the game server to sleep (e.g. Render's
 * free tier). Only active when the web app is built with `VITE_SERVER_URL`, i.e.
 * the page is hosted apart from the server. Same-origin builds skip all of this:
 * if the server delivered the page, it is already awake.
 */

export function normalizeServerUrl(raw: unknown): string {
  return typeof raw === 'string' ? raw.trim().replace(/\/+$/, '') : '';
}

/**
 * The path the page polls. Not `/healthz`: ad blockers carrying EasyPrivacy
 * (Brave Shields among them) refuse `onrender.com/health*` from another site,
 * so the loading screen would never see the server answer.
 */
export const READY_PATH = '/ready';

/** Base URL of the game server; empty means "same origin as the page". */
export const SERVER_URL = normalizeServerUrl(import.meta.env.VITE_SERVER_URL);

export interface WakeOptions {
  signal?: AbortSignal;
  fetchFn?: typeof fetch;
  /** Pause between failed attempts. */
  retryMs?: number;
  /** A sleeping host may hold a request open, so each attempt is bounded. */
  requestTimeoutMs?: number;
  /** Total time before reporting failure. */
  giveUpMs?: number;
}

export type WakeResult = 'ready' | 'timeout' | 'aborted';

/**
 * True only for the server's own health payload. A waking host can answer with
 * a 502 or with its own placeholder page, neither of which counts.
 */
async function ping(baseUrl: string, options: WakeOptions): Promise<boolean> {
  const { signal, fetchFn = fetch, requestTimeoutMs = 15_000 } = options;
  const request = new AbortController();
  const abort = (): void => request.abort();
  const timer = setTimeout(abort, requestTimeoutMs);
  signal?.addEventListener('abort', abort);
  try {
    const response = await fetchFn(`${baseUrl}${READY_PATH}`, {
      cache: 'no-store',
      signal: request.signal,
    });
    if (!response.ok) return false;
    const body = (await response.json()) as { ok?: unknown } | null;
    return body?.ok === true;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', abort);
  }
}

/** Poll the server until it answers, the deadline passes, or the caller aborts. */
export async function waitForServer(
  baseUrl: string,
  options: WakeOptions = {},
): Promise<WakeResult> {
  const { signal, retryMs = 2000, giveUpMs = 120_000 } = options;
  const deadline = Date.now() + giveUpMs;
  for (;;) {
    if (signal?.aborted) return 'aborted';
    if (await ping(baseUrl, options)) return 'ready';
    if (Date.now() >= deadline) return 'timeout';
    await new Promise((resolve) => setTimeout(resolve, retryMs));
  }
}
