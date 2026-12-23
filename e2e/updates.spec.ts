import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ElectronApplication, Page } from '@playwright/test';
import { APP_DIR, expect, launchApp, mainWindow, test } from './app';

/**
 * Update checks against a local update server (electron-updater's generic provider through
 * dev-app-update.yml in the staged app; packaged builds always read GitHub). Nothing is published.
 */
const DEV_CONFIG = join(APP_DIR, 'dev-app-update.yml');
const NOTES = '<h2>New in the test</h2><p>Faster things.</p><script>window.hacked = 1</script>';

let server: Server;
let feed: { version: string; zip: Buffer } = { version: '0.0.1', zip: Buffer.alloc(0) };
let base = '';

/** A real zip (the macOS updater unpacks the download to check it), stored uncompressed. */
function zipOf(bytes: number): Buffer {
  const dir = mkdtempSync(join(tmpdir(), 'treedb-update-zip-'));
  try {
    writeFileSync(join(dir, 'payload.bin'), randomBytes(bytes));
    execFileSync('zip', ['-0', '-q', 'update.zip', 'payload.bin'], { cwd: dir });
    return readFileSync(join(dir, 'update.zip'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function yml(version: string, zip: Buffer): string {
  const name = `TreeDB-${version}-mac-arm64.zip`;
  const sha512 = createHash('sha512').update(zip).digest('base64');
  return [
    `version: ${version}`,
    'files:',
    `  - url: ${name}`,
    `    sha512: ${sha512}`,
    `    size: ${zip.length}`,
    `path: ${name}`,
    `sha512: ${sha512}`,
    `releaseDate: '2026-12-23T00:00:00.000Z'`,
    `releaseNotes: '${NOTES}'`,
    '',
  ].join('\n');
}

// A packaged app ignores dev-app-update.yml and reads only its built-in GitHub feed (D68).
test.skip(!!process.env.TREEDB_EXECUTABLE, 'needs the staged development app');

test.beforeAll(async () => {
  server = createServer((req, res) => {
    if (req.url?.startsWith('/latest')) {
      res.setHeader('content-type', 'text/yaml');
      res.end(yml(feed.version, feed.zip));
    } else if (req.url?.endsWith('.zip')) {
      res.setHeader('content-length', String(feed.zip.length));
      // Slow enough to see progress (the updater reports it about once a second).
      let i = 0;
      const step = Math.max(64 * 1024, Math.ceil(feed.zip.length / 60));
      const send = () => {
        if (i >= feed.zip.length) return void res.end();
        res.write(feed.zip.subarray(i, i + step));
        i += step;
        setTimeout(send, 60);
      };
      send();
    } else res.writeHead(404).end();
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
});

test.afterAll(async () => {
  rmSync(DEV_CONFIG, { force: true });
  await new Promise((r) => server.close(r));
});

async function start(url: string, env: Record<string, string> = {}) {
  writeFileSync(
    DEV_CONFIG,
    `provider: generic\nurl: ${url}\nupdaterCacheDirName: treedb-e2e-updater\n`,
  );
  const userData = mkdtempSync(join(tmpdir(), 'treedb-updates-'));
  const app = await launchApp(userData, env);
  const page = await mainWindow(app);
  await expect(page.getByRole('toolbar', { name: 'Main toolbar' })).toBeVisible({
    timeout: 30_000,
  });
  return {
    app,
    page,
    close: async () => {
      await app.close();
      rmSync(userData, { recursive: true, force: true });
    },
  };
}

/** Help › Check for Updates… (TreeDB › Check for Updates… on macOS), as the user clicks it. */
const menuCheck = (app: ElectronApplication) =>
  app.evaluate(({ Menu }) => {
    const find = (items: Electron.MenuItem[]): Electron.MenuItem | undefined => {
      for (const i of items) {
        if (i.label === 'Check for Updates…') return i;
        const sub = i.submenu && find(i.submenu.items);
        if (sub) return sub;
      }
    };
    const item = find(Menu.getApplicationMenu()!.items);
    if (!item) throw new Error('No Check for Updates… menu item');
    item.click();
  });

const dialog = (page: Page) => page.getByTestId('update-dialog');

test('no update: a manual check says the app is up to date', async () => {
  feed = { version: '2.0.0', zip: Buffer.alloc(0) };
  const { app, page, close } = await start(base);
  try {
    const current = await app.evaluate(({ app: a }) => a.getVersion());
    feed = { version: current, zip: Buffer.alloc(0) };
    await menuCheck(app);
    await expect(dialog(page)).toContainText(`You're on the latest version (${current}).`);
    await page.getByRole('button', { name: 'OK' }).click();
    await expect(dialog(page)).toHaveCount(0);
  } finally {
    await close();
  }
});

test('new version: shows release notes safely, offers to skip it', async () => {
  feed = { version: '99.0.0', zip: zipOf(1024) };
  const { page, close } = await start(base);
  try {
    // The automatic check (10 s after start) finds it and opens the dialog by itself.
    await expect(page.getByRole('heading', { name: 'TreeDB 99.0.0 is available' })).toBeVisible({
      timeout: 20_000,
    });
    const notes = page.getByRole('region', { name: 'Release notes' });
    await expect(notes.getByRole('heading', { name: 'New in the test' })).toBeVisible();
    await expect(notes).toContainText('Faster things.');
    expect(await page.evaluate(() => (window as { hacked?: number }).hacked)).toBeUndefined();
    // A development build cannot install: it points to the download page.
    await expect(page.getByRole('button', { name: 'Open download page' })).toBeVisible();
    await expect(page.getByTestId('update-indicator')).toContainText('Update 99.0.0');

    await page.getByRole('button', { name: 'Skip This Version' }).click();
    await expect(dialog(page)).toHaveCount(0);
    await page.getByRole('button', { name: 'Account menu' }).click();
    await page.getByRole('menuitem', { name: 'Settings' }).click();
    const section = page.getByRole('region', { name: 'Updates' });
    await expect(section).toContainText('Skipped versions: 99.0.0');
    await expect(section.getByTestId('updates-last-checked')).toContainText('Last checked:');
    await expect(section.getByLabel('Check for updates automatically')).toBeChecked();
    await expect(section.getByLabel('Download updates automatically')).not.toBeChecked();
    await expect(section.getByLabel('Include beta versions')).not.toBeChecked();

    // A manual check still shows a skipped version; Reset forgets the skipped list.
    await section.getByRole('button', { name: 'Check now' }).click();
    await expect(page.getByRole('heading', { name: 'TreeDB 99.0.0 is available' })).toBeVisible();
    await page.getByRole('button', { name: 'Later' }).click();
    await section.getByRole('button', { name: 'Reset' }).click();
    await expect(section).toContainText('Skipped versions: none');
  } finally {
    await close();
  }
});

test('offline: the automatic check stays quiet, a manual check explains', async () => {
  // A closed port: connection refused, like having no network.
  const { app, page, close } = await start('http://127.0.0.1:9/');
  try {
    await page.waitForTimeout(12_000); // past the automatic check
    await expect(dialog(page)).toHaveCount(0);
    await menuCheck(app);
    await expect(dialog(page)).toContainText('could not reach GitHub');
    await expect(page.getByRole('button', { name: 'Retry' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Open download page' })).toBeVisible();
  } finally {
    await close();
  }
});

test('download: progress, then restart asks about unsaved work first', async () => {
  test.skip(process.platform !== 'darwin', 'uses the macOS updater with the Electron app bundle');
  test.setTimeout(180_000);
  // Development builds cannot install; this switch lets the test walk through the download (and
  // keeps the update from being installed when the app quits).
  const { app, page, close } = await start(base, { TREEDB_UPDATER_FORCE_INSTALL: '1' });
  try {
    // Squirrel.Mac accepts only an app bundle signed like the running one: in development that is
    // Electron's own signed Electron.app, so the "update" is a zip of that bundle.
    const exe = await app.evaluate(() => process.execPath);
    const bundle = join(exe, '../../..');
    const dir = mkdtempSync(join(tmpdir(), 'treedb-update-bundle-'));
    execFileSync('ditto', ['-c', '-k', '--keepParent', bundle, join(dir, 'update.zip')]);
    feed = { version: '99.0.0', zip: readFileSync(join(dir, 'update.zip')) };
    rmSync(dir, { recursive: true, force: true });
    const totalMb = (feed.zip.length / 1024 / 1024).toFixed(1);

    await menuCheck(app);
    await page.getByRole('button', { name: 'Download & Install' }).click();
    await expect(page.getByRole('progressbar', { name: 'Download progress' })).toBeVisible();
    await expect(dialog(page)).toContainText(new RegExp(`[1-9]\\d* % · [\\d.]+ of ${totalMb} MB`));
    await expect(page.getByTestId('update-indicator')).toContainText(/Updating \d+ %/);
    await expect(page.getByRole('heading', { name: 'Update ready' })).toBeVisible({
      timeout: 120_000,
    });
    await expect(page.getByTestId('update-indicator')).toContainText('Restart to update');

    // Unsaved work: a query tab never saved as a query.
    await page.getByRole('button', { name: 'Later' }).click();
    await page.getByRole('button', { name: 'New Query' }).click();
    await page.locator('.view-lines').first().click();
    await page.keyboard.insertText('SELECT 1');
    await page.waitForTimeout(600); // the editor saves its text to the tab after 400 ms
    await page.getByTestId('update-indicator').click();
    await page.getByRole('button', { name: 'Restart Now' }).click();
    const confirm = page.getByRole('dialog', { name: 'Restart TreeDB now?' });
    await expect(confirm).toContainText('1 query tab is not saved as a query');
    await confirm.getByRole('button', { name: 'Cancel' }).click();
    await expect(confirm).toHaveCount(0);
  } finally {
    await close();
  }
});
