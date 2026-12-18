import { defineConfig } from 'vitest/config';

// Needs the Docker test databases: `pnpm db:up`.
export default defineConfig({
  test: {
    include: ['src/**/*.integration.test.ts'],
    testTimeout: 30_000,
    hookTimeout: 60_000,
    fileParallelism: false,
  },
});
