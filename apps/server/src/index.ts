import { existsSync, readFileSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { ENGINE_VERSION } from '@tetris/engine';
import { Server as SocketServer } from 'socket.io';

/**
 * Phase 1 server shell: health endpoint + static file serving for the built web
 * app. No multiplayer rooms or game protocol yet (see docs/IMPLEMENTATION_PLAN.md,
 * Phase 4). Socket.IO is attached so the transport is wired and smoke-testable.
 */
const port = Number(process.env['PORT'] ?? 3000);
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

const httpServer = createServer((req, res) => {
  const path = new URL(req.url ?? '/', 'http://localhost').pathname;

  if (path === '/healthz') {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ ok: true, engineVersion: ENGINE_VERSION }));
    return;
  }

  const relative = path === '/' ? 'index.html' : decodeURIComponent(path.slice(1));
  const filePath = resolve(join(webDist, relative));

  if (!filePath.startsWith(webDist) || !existsSync(filePath) || statSync(filePath).isDirectory()) {
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('Not found. Build the web app first (npm run build -w @tetris/web).');
    return;
  }

  const type = mimeTypes[extname(filePath)] ?? 'application/octet-stream';
  res.writeHead(200, { 'content-type': type });
  res.end(readFileSync(filePath));
});

const io = new SocketServer(httpServer);
io.on('connection', (socket) => {
  // Phase 1: connection logging only. Room/game events arrive in Phase 4.
  console.log(`client connected: ${socket.id}`);
  socket.on('disconnect', () => {
    console.log(`client disconnected: ${socket.id}`);
  });
});

httpServer.listen(port, () => {
  console.log(`tetris server listening on http://localhost:${port} (engine ${ENGINE_VERSION})`);
});
