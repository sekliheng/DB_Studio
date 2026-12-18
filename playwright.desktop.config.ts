import { defineConfig } from '@playwright/test';

/** Desktop app smoke tests: launch the staged Electron app (run `pnpm desktop:bundle` first). */
export default defineConfig({
  testDir: './e2e-desktop',
  timeout: 60_000,
  workers: 1,
  reporter: process.env.CI ? 'line' : 'list',
});
