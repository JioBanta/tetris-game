import { ENGINE_VERSION } from '@tetris/engine';
import { PROTOCOL_VERSION } from '@tetris/protocol';

import { createApp } from './app.js';

/** Server entrypoint: HTTP + static web app + Socket.IO rooms. */
const port = Number(process.env['PORT'] ?? 3000);
const sweepIntervalMs = Number(process.env['SWEEP_INTERVAL_MS'] ?? 5000);

const app = createApp();
const sweeper = setInterval(app.sweep, sweepIntervalMs);
sweeper.unref();

app.httpServer.listen(port, () => {
  console.log(
    `tetris server listening on http://localhost:${port} (engine ${ENGINE_VERSION}, protocol ${PROTOCOL_VERSION})`,
  );
});

const shutdown = (): void => {
  clearInterval(sweeper);
  void app.close().finally(() => process.exit(0));
};

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
