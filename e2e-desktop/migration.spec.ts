import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { _electron as electron, expect, test, type ElectronApplication } from '@playwright/test';

const APP_DIR = join(import.meta.dirname, '../apps/desktop/build/app');

async function mainWindow(app: ElectronApplication) {
  for (;;) {
    const page = app.windows().find((w) => w.url().startsWith('http://127.0.0.1'));
    if (page) return page;
    await new Promise((r) => setTimeout(r, 200));
  }
}

let appData: string;
test.beforeAll(() => {
  appData = mkdtempSync(join(tmpdir(), 'treedb-migrate-'));
});
test.afterAll(() => rmSync(appData, { recursive: true, force: true }));

test('first start copies the DBStudio data folder, connections and passwords included', async () => {
  // 1. The old app's data: a saved PostgreSQL connection with its encrypted password.
  const old = await electron.launch({
    args: [APP_DIR, `--user-data-dir=${join(appData, 'DBStudio')}`],
  });
  let page = await mainWindow(old);
  await page.getByRole('button', { name: 'New connection' }).first().click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: /PostgreSQL/ }).click();
  await dialog.getByLabel('Connection URI').fill('postgres://dbstudio@127.0.0.1:15432/dbstudio');
  await dialog.getByRole('button', { name: 'Fill in' }).click();
  await dialog.getByLabel('Connection name').fill('Kept connection');
  await dialog.getByLabel('Password', { exact: true }).fill('dbstudio_pw');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toBeHidden();
  await old.close();

  // 2. TreeDB starts with no data folder of its own and finds the old one.
  const app = await electron.launch({
    args: [APP_DIR],
    env: { ...process.env, TREEDB_TEST_APP_DATA: appData },
  });
  page = await mainWindow(app);
  const node = page
    .getByRole('treeitem')
    .filter({ has: page.getByText('Kept connection', { exact: true }) });
  await expect(node).toBeVisible({ timeout: 30_000 });
  // Connecting proves the saved password was decrypted with the carried-over master key.
  await node.getByRole('button', { name: 'Expand' }).click();
  await expect(
    page
      .getByRole('treeitem')
      .filter({ has: page.getByText('dbstudio', { exact: true }) })
      .first(),
  ).toBeVisible();
  const userData = await app.evaluate(({ app: a }) => a.getPath('userData'));
  await app.close();
  expect(userData).toBe(join(appData, 'TreeDB'));
  expect(existsSync(join(userData, 'migrated-from.txt'))).toBe(true);
  expect(existsSync(join(userData, 'master-key.bin'))).toBe(true);
  expect(existsSync(join(userData, 'legacy-master-key.bin'))).toBe(false);
  // The old folder is left as it was.
  expect(existsSync(join(appData, 'DBStudio', 'master-key.bin'))).toBe(true);
});
