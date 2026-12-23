import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  _electron as electron,
  test as base,
  request as playwrightRequest,
  type APIRequestContext,
  type ElectronApplication,
  type Page,
} from '@playwright/test';

export { expect } from '@playwright/test';

/** The staged app (`pnpm desktop:bundle`), or a packaged build with TREEDB_EXECUTABLE. */
export const APP_DIR = join(import.meta.dirname, '../apps/desktop/build/app');

/** Folder for the SQLite files the tests create (same path in every run). */
export const E2E_SQLITE_DIR = join(tmpdir(), 'treedb-e2e-sqlite');
mkdirSync(E2E_SQLITE_DIR, { recursive: true });

/** Launch TreeDB with its own empty user data folder. */
export async function launchApp(
  userData: string,
  env: Record<string, string> = {},
): Promise<ElectronApplication> {
  const executablePath = process.env.TREEDB_EXECUTABLE;
  const args = [`--user-data-dir=${userData}`];
  return electron.launch({
    ...(executablePath ? { executablePath, args } : { args: [APP_DIR, ...args] }),
    env: { ...(process.env as Record<string, string>), ...env },
  });
}

/** The main window (the splash screen opens first, from a data: URL). */
export async function mainWindow(app: ElectronApplication): Promise<Page> {
  for (;;) {
    const page = app.windows().find((w) => w.url().startsWith('http://127.0.0.1'));
    if (page) return page;
    await new Promise((r) => setTimeout(r, 200));
  }
}

interface Worker {
  electronApp: ElectronApplication;
  /** Origin of the local server, e.g. http://127.0.0.1:53124. */
  origin: string;
  /** API client signed in as the local user (the page's own session cookie). */
  api: APIRequestContext;
  downloadDir: string;
}

/**
 * Tests run against the desktop app: one app per worker (the app DB and the local admin are shared,
 * as the browser suite shared one server), and `page` is its main window. `page.goto('/x')` and
 * `page.request` work relative to the local server, as they did against the web server.
 */
export const test = base.extend<{ downloads: Downloads }, Worker>({
  electronApp: [
    // Playwright reads the fixture's dependencies from this (empty) destructuring.
    // eslint-disable-next-line no-empty-pattern
    async ({}, use) => {
      const userData = mkdtempSync(join(tmpdir(), 'treedb-e2e-'));
      const downloadDir = join(userData, 'downloads');
      mkdirSync(downloadDir);
      const app = await launchApp(userData, { TREEDB_E2E_DOWNLOADS: downloadDir });
      await use(app);
      await app.close();
      rmSync(userData, { recursive: true, force: true });
    },
    { scope: 'worker', timeout: 60_000 },
  ],
  downloadDir: [
    async ({ electronApp }, use) => {
      await use(await electronApp.evaluate(() => process.env.TREEDB_E2E_DOWNLOADS!));
    },
    { scope: 'worker' },
  ],
  origin: [
    async ({ electronApp }, use) => {
      await use(new URL((await mainWindow(electronApp)).url()).origin);
    },
    { scope: 'worker' },
  ],
  api: [
    async ({ electronApp, origin }, use) => {
      const cookies = await electronApp.evaluate(({ session }) =>
        session.defaultSession.cookies.get({ name: 'treedb_session' }),
      );
      const api = await playwrightRequest.newContext({
        baseURL: origin,
        extraHTTPHeaders: { cookie: `treedb_session=${cookies[0]!.value}` },
      });
      await use(api);
      await api.dispose();
    },
    { scope: 'worker' },
  ],
  page: async ({ electronApp, origin, api }, use) => {
    const page = await mainWindow(electronApp);
    const goto = page.goto.bind(page);
    page.goto = (url, options) => goto(new URL(url, origin).href, options);
    Object.defineProperty(page, 'request', { value: api, configurable: true });
    await use(page);
    await page.unrouteAll({ behavior: 'ignoreErrors' });
    page.removeAllListeners('dialog');
  },
  downloads: async ({ electronApp, downloadDir }, use) => {
    await use(new Downloads(electronApp, downloadDir));
  },
});

/** Files the app saved: TREEDB_E2E_DOWNLOADS makes it save without the Save dialog. */
export class Downloads {
  constructor(
    private readonly app: ElectronApplication,
    readonly dir: string,
  ) {}

  /** Call before the click that downloads; resolves to the saved file's path. */
  next(): Promise<string> {
    const before = this.count();
    return before.then(async (n) => {
      for (let i = 0; i < 300; i++) {
        const done = await this.app.evaluate(
          (_e, from) => (globalThis as { __e2eDownloads?: string[] }).__e2eDownloads?.[from],
          n,
        );
        if (done) return done;
        await new Promise((r) => setTimeout(r, 100));
      }
      throw new Error('No download finished within 30 s');
    });
  }

  private count(): Promise<number> {
    return this.app.evaluate(
      () => (globalThis as { __e2eDownloads?: string[] }).__e2eDownloads?.length ?? 0,
    );
  }
}
