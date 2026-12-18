import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { expect, test, type Page } from '@playwright/test';
import { E2E_SQLITE_DIR } from '../playwright.config';
import { expand, signInAdmin, treeNode } from './helpers';

// SQLite files keep this suite free of Docker: a source, a target to sync, a restore target.
const fileA = join(E2E_SQLITE_DIR, 'e2e-sync-a.db');
const fileB = join(E2E_SQLITE_DIR, 'e2e-sync-b.db');
const fileC = join(E2E_SQLITE_DIR, 'e2e-sync-c.db');

async function addSqlite(page: Page, name: string, filePath: string) {
  const res = await page.request.post('/api/connections', {
    data: {
      name,
      engine: 'sqlite',
      filePath,
      advanced: { engineOptions: { createIfMissing: true } },
    },
  });
  expect(res.status()).toBe(201);
}

async function open(page: Page, ...labels: string[]) {
  for (const label of labels) {
    const node = treeNode(page, label);
    if ((await node.getAttribute('aria-expanded')) !== 'true') await expand(page, label);
  }
}

function sql<T = Record<string, unknown>>(file: string, query: string): T[] {
  const db = new DatabaseSync(file);
  try {
    return db.prepare(query).all() as T[];
  } finally {
    db.close();
  }
}

test.describe.serial('structure sync, data sync, backup and restore', () => {
  test.beforeAll(() => {
    for (const f of [fileA, fileB, fileC]) rmSync(f, { force: true });
    const a = new DatabaseSync(fileA);
    a.exec(`CREATE TABLE items (id INTEGER PRIMARY KEY, name TEXT NOT NULL, price REAL, tag TEXT);
            CREATE VIEW cheap AS SELECT id, name FROM items WHERE price < 50;
            INSERT INTO items VALUES (1, 'Lamp', 19.5, 'x'), (2, 'Desk', 240, NULL), (3, 'Chair', 35, 'y');`);
    a.close();
    const b = new DatabaseSync(fileB);
    b.exec(`CREATE TABLE items (id INTEGER PRIMARY KEY, name TEXT NOT NULL, price REAL);
            CREATE TABLE legacy (id INTEGER PRIMARY KEY);
            INSERT INTO items VALUES (1, 'Lamp', 19.5), (2, 'Desk (old)', 240), (9, 'Gone', 1);`);
    b.close();
  });
  test.afterAll(() => {
    for (const f of [fileA, fileB, fileC]) rmSync(f, { force: true });
  });

  test.beforeEach(async ({ page }) => {
    await signInAdmin(page);
  });

  test('structure sync compares, shows a diff and deploys after confirmation', async ({ page }) => {
    await addSqlite(page, 'Sync A', fileA);
    await addSqlite(page, 'Sync B', fileB);
    await addSqlite(page, 'Sync C', fileC);
    await page.reload();
    await open(page, 'Sync A');
    await treeNode(page, 'main').click({ button: 'right', position: { x: 40, y: 8 } });
    await page.getByRole('menuitem', { name: 'Structure Synchronization…' }).click();

    const wizard = page.getByRole('dialog', { name: 'Structure Synchronization' });
    await wizard.locator('#ss-dst-conn').selectOption({ label: 'Sync B (sqlite)' });
    await wizard.getByRole('button', { name: 'Next' }).click();
    await expect(wizard.getByTestId('compare-summary')).toHaveText('3 different, 0 identical');
    const tree = wizard.getByRole('tree', { name: 'Differences' });
    await expect(tree.getByRole('group', { name: 'Different' })).toContainText('items');
    await expect(tree.getByRole('group', { name: 'Only in source (create)' })).toContainText(
      'cheap',
    );
    await expect(tree.getByRole('group', { name: 'Only in target (drop)' })).toContainText(
      'legacy',
    );
    await tree.getByRole('treeitem', { name: /items/ }).click();
    await expect(wizard.getByTestId('diff-viewer')).toContainText('Source: items');
    await expect(wizard.getByTestId('diff-viewer')).toContainText('tag');

    await wizard.getByRole('button', { name: 'Next' }).click();
    await expect(wizard.getByTestId('sql-preview')).toContainText('ADD COLUMN "tag"');
    await expect(wizard.getByTestId('sql-preview')).toContainText('CREATE VIEW "cheap"');
    await expect(wizard.getByTestId('sql-preview')).toContainText('DROP TABLE "legacy"');
    const deploy = wizard.getByRole('button', { name: 'Deploy' });
    await expect(deploy).toBeDisabled();
    await wizard.getByLabel('I understand this deletes or replaces data on the target').check();
    await deploy.click();
    await expect(wizard.getByTestId('job-status')).toHaveText('Done');
    const tables = sql<{ name: string }>(
      fileB,
      "SELECT name FROM sqlite_master WHERE type IN ('table','view') ORDER BY name",
    ).map((r) => r.name);
    expect(tables).toEqual(['cheap', 'items']);
    expect(sql(fileB, 'SELECT tag FROM items WHERE id = 1')).toEqual([{ tag: null }]);
  });

  test('data sync compares rows, then applies them', async ({ page }) => {
    await open(page, 'Sync A', 'main', 'Tables');
    await treeNode(page, 'items').click({ button: 'right', position: { x: 40, y: 8 } });
    await page.getByRole('menuitem', { name: 'Data Synchronization…' }).click();
    const wizard = page.getByRole('dialog', { name: 'Data Synchronization' });
    await wizard.locator('#ds-dst-conn').selectOption({ label: 'Sync B (sqlite)' });
    await wizard.getByRole('button', { name: 'Next' }).click();
    await expect(wizard.getByRole('checkbox', { name: 'items', exact: true })).toBeChecked();
    await wizard.getByLabel('Delete rows of items').check();
    await wizard.getByRole('button', { name: 'Next' }).click();

    await wizard.getByRole('button', { name: 'Compare', exact: true }).click();
    const row = wizard.getByTestId('data-sync-row');
    await expect(row).toContainText('items');
    // id 3 is new, ids 1 and 2 differ (tag / name), id 9 is only on the target.
    await expect(row.locator('td')).toHaveText(['items', '1', '2', '1', '0']);
    const diffs = wizard.getByRole('list', { name: 'Differing rows' });
    await expect(diffs.getByTestId('row-diff')).toHaveCount(4);
    for (const text of ['Insertid=3', 'Desk (old) → Desk', 'Deleteid=9'])
      await expect(diffs).toContainText(text);
    expect(sql(fileB, 'SELECT count(*) AS n FROM items')).toEqual([{ n: 3 }]);

    await wizard.getByRole('button', { name: 'Next' }).click();
    await expect(wizard.getByTestId('sql-preview')).toContainText('DELETE FROM "items"');
    await wizard.getByLabel('I understand this deletes or replaces data on the target').check();
    await wizard.getByRole('button', { name: 'Apply changes' }).click();
    await expect(wizard.getByTestId('job-status')).toHaveText('Done');
    expect(sql(fileB, 'SELECT id, name, tag FROM items ORDER BY id')).toEqual(
      sql(fileA, 'SELECT id, name, tag FROM items ORDER BY id'),
    );
  });

  test('back up a database, restore it elsewhere and delete the backup', async ({ page }) => {
    await open(page, 'Sync A');
    await treeNode(page, 'main').click({ button: 'right', position: { x: 40, y: 8 } });
    await page.getByRole('menuitem', { name: 'Backup…' }).click();
    const wizard = page.getByRole('dialog', { name: 'Backup' });
    await wizard.getByRole('button', { name: 'Next' }).click();
    await wizard.getByRole('button', { name: 'Next' }).click();
    await wizard.getByLabel('Name').fill('A nightly');
    await wizard.getByRole('button', { name: 'Back up' }).click();
    await expect(wizard.getByTestId('job-status')).toHaveText('Done');
    await wizard.getByRole('button', { name: 'Close' }).last().click();

    await page.getByRole('button', { name: 'Backup', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Backups' }).click();
    const backup = page.getByTestId('backup-row').filter({ hasText: 'A nightly' });
    await expect(backup).toContainText('Sync A');
    await backup.getByRole('button', { name: 'Restore' }).click();

    const restore = page.getByRole('dialog', { name: 'Restore A nightly' });
    await restore.locator('#rs-dst-conn').selectOption({ label: 'Sync C (sqlite)' });
    for (let i = 0; i < 3; i++) await restore.getByRole('button', { name: 'Next' }).click();
    await expect(restore.getByTestId('sql-preview')).toContainText('CREATE TABLE "items"');
    await restore.getByRole('button', { name: 'Restore' }).click();
    await expect(restore.getByTestId('job-status')).toHaveText('Done');
    expect(sql(fileC, 'SELECT count(*) AS n FROM items')).toEqual([{ n: 3 }]);
    expect(sql(fileC, 'SELECT count(*) AS n FROM cheap')).toEqual([{ n: 2 }]);
    await restore.getByRole('button', { name: 'Close' }).last().click();

    await backup.getByRole('button', { name: 'Delete A nightly' }).click();
    await page
      .getByRole('dialog', { name: 'Delete backup' })
      .getByRole('button', { name: 'Delete' })
      .click();
    await expect(backup).toHaveCount(0);
  });
});
