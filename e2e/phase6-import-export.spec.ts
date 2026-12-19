import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { expect, test, type Page } from '@playwright/test';
import { E2E_SQLITE_DIR } from '../playwright.config';
import { expand, signInAdmin, treeNode } from './helpers';

// SQLite files keep this suite free of Docker: one source database, one transfer target.
const source = join(E2E_SQLITE_DIR, 'e2e-jobs-src.db');
const target = join(E2E_SQLITE_DIR, 'e2e-jobs-dst.db');
const csv = join(E2E_SQLITE_DIR, 'people.csv');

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

async function showTables(page: Page, conn: string) {
  for (const label of [conn, 'main', 'Tables']) {
    const node = treeNode(page, label);
    if ((await node.getAttribute('aria-expanded')) !== 'true') await expand(page, label);
  }
}

function rows(file: string, sql: string) {
  const db = new DatabaseSync(file);
  try {
    return db.prepare(sql).all();
  } finally {
    db.close();
  }
}

test.describe.serial('import, export and data transfer', () => {
  test.beforeAll(() => {
    for (const f of [source, target]) rmSync(f, { force: true });
    const db = new DatabaseSync(source);
    db.exec(`CREATE TABLE items (id INTEGER PRIMARY KEY, name TEXT NOT NULL, price REAL);
             INSERT INTO items (name, price) VALUES ('Lamp', 19.5), ('Desk, oak', 240), ('Chair', NULL);`);
    db.close();
    writeFileSync(csv, 'id;full_name;born\n1;Ada Lovelace;10/12/1815\n2;Alan Turing;23/06/1912\n');
  });
  test.afterAll(() => {
    for (const f of [source, target, csv]) rmSync(f, { force: true });
  });

  test.beforeEach(async ({ page }) => {
    await signInAdmin(page);
  });

  test('export a table to CSV, download it and save the settings as a profile', async ({
    page,
  }) => {
    await addSqlite(page, 'Jobs source', source);
    await addSqlite(page, 'Jobs target', target);
    await page.reload();
    await showTables(page, 'Jobs source');
    await treeNode(page, 'items').click({ button: 'right', position: { x: 40, y: 8 } });
    await page.getByRole('menuitem', { name: 'Export Wizard…' }).click();

    const wizard = page.getByRole('dialog', { name: 'Export Wizard' });
    await expect(wizard.getByRole('checkbox', { name: 'items' })).toBeChecked();
    await wizard.getByRole('button', { name: 'Next' }).click();
    await wizard.getByRole('radio', { name: /^CSV/ }).check();
    await wizard.getByRole('button', { name: 'Next' }).click();
    // Columns: leave "price" out.
    await wizard.getByRole('checkbox', { name: 'price' }).uncheck();
    await wizard.getByRole('button', { name: 'Next' }).click();
    await wizard.getByRole('button', { name: 'Next' }).click();
    await expect(wizard.getByTestId('sql-preview')).toContainText(
      'SELECT "id", "name" FROM "items"',
    );

    await wizard.getByRole('button', { name: 'Save profile' }).click();
    await wizard.getByLabel('Profile name').fill('Items to CSV');
    await wizard.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByText('Saved profile "Items to CSV"')).toBeVisible();

    await wizard.getByRole('button', { name: 'Start' }).click();
    await expect(wizard.getByTestId('job-status')).toHaveText('Done');
    await expect(wizard.getByTestId('job-counts')).toHaveText('3 rows');
    const download = page.waitForEvent('download');
    await wizard.getByRole('button', { name: 'Download items.csv' }).click();
    const file = await (await download).path();
    expect(readFileSync(file, 'utf8')).toBe('id,name\n1,Lamp\n2,"Desk, oak"\n3,Chair\n');
    await wizard.getByRole('button', { name: 'Close' }).last().click();

    // The Jobs tab lists the job and the profile; running the profile starts another export.
    await page.getByTestId('status-jobs').click();
    await expect(page.getByTestId('job-row').first()).toContainText('Export items to CSV');
    // Other tests of the same admin may have left jobs in the list.
    const jobs = await page.getByTestId('job-row').count();
    await page.getByRole('button', { name: 'Run Items to CSV' }).click();
    await expect(page.getByTestId('job-row')).toHaveCount(jobs + 1);
    await expect(page.getByTestId('job-row').first()).toContainText('Items to CSV');
  });

  test('import a CSV file into a new table', async ({ page }) => {
    await showTables(page, 'Jobs source');
    await treeNode(page, 'main').click({ button: 'right', position: { x: 40, y: 8 } });
    await page.getByRole('menuitem', { name: 'Import Wizard…' }).click();
    const wizard = page.getByRole('dialog', { name: 'Import Wizard' });
    await wizard.getByLabel('Choose a file').setInputFiles(csv);
    await expect(wizard.getByText('people.csv')).toBeVisible();
    await wizard.getByRole('button', { name: 'Next' }).click();

    await wizard.getByLabel('Field separator').selectOption(';');
    await wizard.getByLabel('Dates look like').selectOption('DMY');
    await expect(wizard.getByTestId('import-sample')).toContainText('Ada Lovelace');
    await expect(wizard.getByTestId('import-sample')).toContainText('date');
    await wizard.getByRole('button', { name: 'Next' }).click();

    await expect(wizard.getByLabel('Table', { exact: true })).toHaveValue('people');
    await wizard.getByRole('button', { name: 'Next' }).click();
    await wizard.getByLabel('Column name for full_name').fill('name');
    await wizard.getByRole('checkbox', { name: 'Primary key' }).first().check();
    await wizard.getByRole('button', { name: 'Next' }).click();
    await wizard.getByRole('button', { name: 'Next' }).click();
    const preview = wizard.getByTestId('sql-preview');
    await expect(preview).toContainText('CREATE TABLE "people"');
    await expect(preview).toContainText("('1', 'Ada Lovelace', '1815-12-10')");
    await wizard.getByRole('button', { name: 'Start' }).click();
    await expect(wizard.getByTestId('job-status')).toHaveText('Done');
    expect(rows(source, 'SELECT id, name, born FROM people ORDER BY id')).toEqual([
      { id: 1, name: 'Ada Lovelace', born: '1815-12-10' },
      { id: 2, name: 'Alan Turing', born: '1912-06-23' },
    ]);
  });

  test('transfer tables to another connection; replacing them needs confirmation', async ({
    page,
  }) => {
    await showTables(page, 'Jobs source');
    await treeNode(page, 'Jobs source').click();
    await page.getByRole('button', { name: 'Data', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Data Transfer…' }).click();
    const wizard = page.getByRole('dialog', { name: 'Data Transfer' });
    await wizard.locator('#tr-dst-conn').selectOption({ label: 'Jobs target (sqlite)' });
    await wizard.getByRole('button', { name: 'Next' }).click();
    await wizard.getByRole('checkbox', { name: 'items' }).check();
    await wizard.getByLabel('Target name for items').fill('items_copy');
    for (let i = 0; i < 3; i++) await wizard.getByRole('button', { name: 'Next' }).click();
    await expect(wizard.getByTestId('sql-preview')).toContainText('CREATE TABLE "items_copy"');
    await wizard.getByRole('button', { name: 'Start' }).click();
    await expect(wizard.getByTestId('job-status')).toHaveText('Done');
    expect(rows(target, 'SELECT COUNT(*) AS n FROM items_copy')).toEqual([{ n: 3 }]);
    await wizard.getByRole('button', { name: 'Close' }).last().click();

    // Again, dropping the existing target table first: destructive, so it must be confirmed.
    await page.getByRole('button', { name: 'Data', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Data Transfer…' }).click();
    await wizard.locator('#tr-dst-conn').selectOption({ label: 'Jobs target (sqlite)' });
    await wizard.getByRole('button', { name: 'Next' }).click();
    await wizard.getByRole('checkbox', { name: 'items' }).check();
    await wizard.getByLabel('Target name for items').fill('items_copy');
    await wizard.getByRole('button', { name: 'Next' }).click();
    await wizard.getByLabel('Drop target tables first (deletes them)').check();
    await wizard.getByRole('button', { name: 'Next' }).click();
    await wizard.getByRole('button', { name: 'Next' }).click();
    await expect(wizard.getByTestId('sql-preview')).toContainText('DROP TABLE "items_copy"');
    const start = wizard.getByRole('button', { name: 'Start' });
    await expect(start).toBeDisabled();
    await wizard.getByLabel('I understand this deletes or replaces data on the target').check();
    await start.click();
    await expect(wizard.getByTestId('job-status')).toHaveText('Done');
    expect(rows(target, 'SELECT COUNT(*) AS n FROM items_copy')).toEqual([{ n: 3 }]);
  });
});
