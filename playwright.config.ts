import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  timeout: 60_000,
  retries: 0,
  workers: 1,
  reporter: 'list',
  use: {
    baseURL: 'http://localhost:5173',
    trace: 'retain-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
  ],
  webServer: [
    {
      // Backend serving Socket.IO (Vite proxies /socket.io to this port).
      command:
        'npm run build -w @tetris/engine && npm run build -w @tetris/protocol && npm run build -w @tetris/server && node apps/server/dist/index.js',
      url: 'http://localhost:3900/healthz',
      reuseExistingServer: false,
      timeout: 120_000,
      env: { PORT: '3900' },
    },
    {
      command: 'npm run dev -w @tetris/web -- --port 5173 --strictPort',
      url: 'http://localhost:5173',
      reuseExistingServer: false,
      timeout: 60_000,
      env: { MP_SERVER_PORT: '3900' },
    },
  ],
});
