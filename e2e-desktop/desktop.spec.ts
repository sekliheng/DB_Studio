import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  _electron as electron,
  expect,
  test,
  type ElectronApplication,
  type Page,
} from '@playwright/test';

const APP_DIR = join(import.meta.dirname, '../apps/desktop/build/app');

let app: ElectronApplication;
let userData: string;

test.beforeAll(async () => {
  userData = mkdtempSync(join(tmpdir(), 'treedb-desktop-'));
  // TREEDB_EXECUTABLE: test a packaged build (e.g. release/mac-arm64/TreeDB.app/Contents/MacOS/TreeDB).
  const executablePath = process.env.TREEDB_EXECUTABLE ?? process.env.DBSTUDIO_EXECUTABLE;
  app = await electron.launch(
    executablePath
      ? { executablePath, args: [`--user-data-dir=${userData}`] }
      : { args: [APP_DIR, `--user-data-dir=${userData}`] },
  );
});
/** The main window (the splash screen opens first, from a data: URL). */
async function mainWindow(): Promise<Page> {
  for (;;) {
    const page = app.windows().find((w) => w.url().startsWith('http://127.0.0.1'));
    if (page) return page;
    await new Promise((r) => setTimeout(r, 200));
  }
}

test.afterAll(async () => {
  await app?.close();
  rmSync(userData, { recursive: true, force: true });
});

test('opens signed in as the local admin, with no sign-in or sign-out', async () => {
  const page = await mainWindow();
  await expect(page.getByRole('toolbar', { name: 'Main toolbar' })).toBeVisible({
    timeout: 30_000,
  });
  // Served from the bundled server on a random loopback port.
  expect(page.url()).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/$/);
  await expect(page.getByRole('heading', { name: 'Welcome to TreeDB', exact: true })).toBeVisible();
  await expect(page).toHaveTitle(/TreeDB$/);
  await expect(page.locator('html')).toHaveClass(/brand-treedb/);
  await page.getByRole('button', { name: 'Account menu' }).click();
  await expect(page.getByRole('menuitem', { name: 'Sign out' })).toHaveCount(0);
  await expect(page.getByRole('menuitem', { name: 'Manage users' })).toHaveCount(0);
  await page.keyboard.press('Escape');
});

test('connects to PostgreSQL and browses its databases', async () => {
  const page = await mainWindow();
  await page.getByRole('button', { name: 'New connection' }).first().click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: /PostgreSQL/ }).click();
  await dialog.getByLabel('Connection URI').fill('postgres://dbstudio@127.0.0.1:15432/dbstudio');
  await dialog.getByRole('button', { name: 'Fill in' }).click();
  await dialog.getByLabel('Connection name').fill('Desktop PG');
  await dialog.getByLabel('Password', { exact: true }).fill('dbstudio_pw');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toBeHidden();
  const node = page
    .getByRole('treeitem')
    .filter({ has: page.getByText('Desktop PG', { exact: true }) });
  await node.getByRole('button', { name: 'Expand' }).click();
  await expect(
    page
      .getByRole('treeitem')
      .filter({ has: page.getByText('dbstudio', { exact: true }) })
      .first(),
  ).toBeVisible();
});

test('creates a SQLite database anywhere through the native file dialog', async () => {
  const file = join(userData, 'picked.db');
  // Stand in for the user choosing a location in the save dialog.
  await app.evaluate(({ dialog }, path) => {
    dialog.showSaveDialog = (async () => ({ canceled: false, filePath: path })) as never;
  }, file);
  const page = await mainWindow();
  await page.getByRole('button', { name: 'New connection' }).first().click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: /SQLite/ }).click();
  await dialog.getByRole('button', { name: 'New…' }).click();
  await expect(dialog.getByLabel('File path')).toHaveValue(file);
  await expect(dialog.getByLabel('Create the file if it does not exist')).toBeChecked();
  await expect(dialog.getByLabel('Connection name')).toHaveValue('picked.db');
  await dialog.getByRole('button', { name: 'Test connection' }).click();
  await expect(dialog.getByText(/Connected: SQLite 3\./)).toBeVisible();
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toBeHidden();
  await page
    .getByRole('treeitem')
    .filter({ has: page.getByText('picked.db', { exact: true }) })
    .getByRole('button', { name: 'Expand' })
    .click();
  await expect(
    page.getByRole('treeitem').filter({ has: page.getByText('main', { exact: true }) }),
  ).toBeVisible();
});

test('keeps data in the user data folder and the master key out of plain text', async () => {
  const files = await app.evaluate(({ app: a }) => {
    const fs = process.getBuiltinModule('node:fs');
    return fs.readdirSync(a.getPath('userData'));
  });
  expect(files).toContain('appdb');
  // macOS and Windows always have a keychain: the key is sealed, never stored in plain text.
  if (process.platform !== 'linux') {
    expect(files).toContain('master-key.bin');
    expect(files).not.toContain('master-key.txt');
  } else expect(files.some((f) => f.startsWith('master-key'))).toBe(true);
});
