import { defineConfig } from '@playwright/test';

/**
 * End-to-end tests against the TreeDB desktop app (Playwright's Electron support). Run
 * `pnpm desktop:bundle` first (`pnpm test:e2e` does), and `pnpm db:up` for the test databases.
 * TREEDB_EXECUTABLE=<path> tests a packaged build instead of the staged app.
 */
export default defineConfig({
  testDir: './e2e',
  timeout: 60_000,
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? 'line' : [['list'], ['html', { open: 'never' }]],
  use: { trace: 'retain-on-failure' },
});
