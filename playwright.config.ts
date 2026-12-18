import { randomBytes } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defineConfig, devices } from '@playwright/test';

const API_PORT = 4100;
const WEB_PORT = 5174;
/** The only folder the e2e server lets SQLite connections open (same path in every worker). */
export const E2E_SQLITE_DIR = join(tmpdir(), 'dbstudio-e2e-sqlite');
mkdirSync(E2E_SQLITE_DIR, { recursive: true });

export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? 'line' : [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL: `http://localhost:${WEB_PORT}`,
    trace: 'retain-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: [
    {
      // Fresh in-memory app DB on every run, so tests start from "needs setup".
      command: 'pnpm --filter @dbstudio/server exec tsx src/index.ts',
      url: `http://127.0.0.1:${API_PORT}/api/health`,
      reuseExistingServer: false,
      timeout: 60_000,
      env: {
        PORT: String(API_PORT),
        HOST: '127.0.0.1',
        APP_DB_URL: 'pglite://memory',
        APP_MASTER_KEY: randomBytes(32).toString('base64'),
        LOG_LEVEL: 'warn',
        ALLOW_REGISTRATION: 'true',
        AUTH_RATE_LIMIT: '1000',
        SQLITE_DIRS: E2E_SQLITE_DIR,
        FILES_DIR: join(tmpdir(), 'dbstudio-e2e-files'),
      },
    },
    {
      command: `pnpm --filter @dbstudio/web exec vite --port ${WEB_PORT} --strictPort --bypass-lock`,
      url: `http://localhost:${WEB_PORT}`,
      reuseExistingServer: false,
      timeout: 60_000,
      env: { API_URL: `http://127.0.0.1:${API_PORT}` },
    },
  ],
});
