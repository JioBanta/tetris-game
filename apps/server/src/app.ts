import { existsSync, readFileSync, statSync } from 'node:fs';
import { createServer, type Server as HttpServer } from 'node:http';
import { extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { ENGINE_VERSION } from '@tetris/engine';
import { PROTOCOL_VERSION } from '@tetris/protocol';

import { attachMultiplayer } from './mp.js';

const here = fileURLToPath(new URL('.', import.meta.url));
const webDist = resolve(here, '../../web/dist');

const mimeTypes: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

/** HTTP + static serving + Socket.IO multiplayer. No room logic here (see mp.ts/rooms.ts). */
export function createApp(): {
  httpServer: HttpServer;
  rooms: ReturnType<typeof attachMultiplayer>['rooms'];
  matches: ReturnType<typeof attachMultiplayer>['matches'];
  io: ReturnType<typeof attachMultiplayer>['io'];
  sweep: () => void;
  close: () => Promise<void>;
} {
  const httpServer = createServer((req, res) => {
    const path = new URL(req.url ?? '/', 'http://localhost').pathname;

    // `/healthz` is for the host's health check. `/ready` is the same answer for
    // browsers, whose content blockers may refuse a path starting with /health.
    if (path === '/healthz' || path === '/ready') {
      // Readable cross-origin so a separately hosted web app can wait for wake-up.
      res.writeHead(200, {
        'content-type': 'application/json',
        'access-control-allow-origin': '*',
      });
      res.end(
        JSON.stringify({
          ok: true,
          engineVersion: ENGINE_VERSION,
          protocolVersion: PROTOCOL_VERSION,
        }),
      );
      return;
    }

    const relative = path === '/' ? 'index.html' : decodeURIComponent(path.slice(1));
    const filePath = resolve(join(webDist, relative));

    if (
      !filePath.startsWith(webDist) ||
      !existsSync(filePath) ||
      statSync(filePath).isDirectory()
    ) {
      res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
      res.end('Not found. Build the web app first (npm run build -w @tetris/web).');
      return;
    }

    const type = mimeTypes[extname(filePath)] ?? 'application/octet-stream';
    res.writeHead(200, { 'content-type': type });
    res.end(readFileSync(filePath));
  });

  const { io, rooms, matches, sweep, disposeAll } = attachMultiplayer(httpServer);

  return {
    httpServer,
    io,
    rooms,
    matches,
    sweep,
    close: () =>
      new Promise<void>((resolveClose) => {
        disposeAll();
        io.close(() => resolveClose());
      }),
  };
}
