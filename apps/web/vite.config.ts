import { fileURLToPath } from 'node:url';

import { svelte } from '@sveltejs/vite-plugin-svelte';
import { defineConfig } from 'vite';

const engineSource = fileURLToPath(new URL('../../packages/engine/src/index.ts', import.meta.url));
const protocolSource = fileURLToPath(
  new URL('../../packages/protocol/src/index.ts', import.meta.url),
);

// https://vite.dev/config/
export default defineConfig({
  plugins: [svelte()],
  resolve: {
    alias: {
      // Dev/build use workspace sources directly; the server consumes built packages.
      '@tetris/engine': engineSource,
      '@tetris/protocol': protocolSource,
    },
  },
  server: {
    proxy: {
      // MP_SERVER_PORT lets tests run the backend away from a busy port 3000.
      '/socket.io': { target: `http://localhost:${process.env.MP_SERVER_PORT ?? 3000}`, ws: true },
      '/healthz': `http://localhost:${process.env.MP_SERVER_PORT ?? 3000}`,
    },
  },
});
