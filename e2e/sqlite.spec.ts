import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { expect, test, type Page } from '@playwright/test';
import { E2E_SQLITE_DIR } from '../playwright.config';
import { expand, signInAdmin, treeNode } from './helpers';

// SQLite needs no Docker: the test writes its own database file in the folder the server allows.
const file = join(E2E_SQLITE_DIR, 'e2e-shop.db');

async function openNewSqliteDialog(page: Page) {
  await page.getByRole('button', { name: 'New connection' }).first().click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: /SQLite/ }).click();
  return dialog;
}

test.describe.serial('SQLite connections', () => {
  test.beforeAll(() => {
    rmSync(file, { force: true });
    const db = new DatabaseSync(file);
    db.exec(`CREATE TABLE customers (id INTEGER PRIMARY KEY, name TEXT NOT NULL);
             INSERT INTO customers (name) VALUES ('Ann'), ('Bob');
             CREATE VIEW customer_names AS SELECT name FROM customers;`);
    db.close();
  });

  test.afterAll(() => rmSync(file, { force: true }));

  test.beforeEach(async ({ page }) => {
    await signInAdmin(page);
  });

  test('connect to a SQLite file, browse it and open table data', async ({ page }) => {
    const dialog = await openNewSqliteDialog(page);
    await dialog.getByLabel('Connection name').fill('Local SQLite');
    await dialog.getByLabel('File path').fill(file);
    await dialog.getByRole('button', { name: 'Test connection' }).click();
    await expect(dialog.getByText(/Connected: SQLite 3\./)).toBeVisible();
    await dialog.getByRole('button', { name: 'Save' }).click();
    await expect(dialog).toBeHidden();

    await expand(page, 'Local SQLite');
    await expand(page, 'main');
    await expand(page, 'Tables');
    await treeNode(page, 'customers').click();
    await expect(page.getByTestId('ddl')).toContainText('CREATE TABLE customers');

    await treeNode(page, 'customers').dblclick();
    const grid = page.getByTestId('data-tab').getByRole('grid');
    await expect(grid.getByRole('gridcell', { name: 'Bob' })).toBeVisible();
  });

  test('the table designer rebuilds a SQLite table and keeps its rows', async ({ page }) => {
    for (const label of ['Local SQLite', 'main', 'Tables']) {
      const node = treeNode(page, label);
      if ((await node.getAttribute('aria-expanded')) !== 'true') await expand(page, label);
    }
    await treeNode(page, 'customers').click({ button: 'right', position: { x: 40, y: 8 } });
    await page.getByRole('menuitem', { name: 'Design' }).click();
    const d = page.getByTestId('designer');
    // SQLite has no comments; its own table options replace the server engines' ones.
    await expect(d.getByRole('tab', { name: 'Comment' })).toHaveCount(0);
    await d.getByRole('tab', { name: 'Options' }).click();
    await expect(d.getByLabel('STRICT')).toBeVisible();
    await d.getByRole('tab', { name: 'Fields' }).click();
    const fields = d.getByRole('table', { name: 'Fields' });
    await fields.getByLabel('Type').last().fill('varchar');
    await fields.getByLabel('Length').last().fill('50');

    await d.getByRole('button', { name: 'Save' }).click();
    const preview = page.getByTestId('sql-preview');
    await expect(preview).toContainText('CREATE TABLE "_dbs_new_customers"');
    await expect(page.getByText(/cannot make this change in place/)).toBeVisible();
    await page.getByRole('dialog').getByRole('button', { name: 'Execute' }).click();
    await expect(page.getByRole('dialog')).toBeHidden();

    const db = new DatabaseSync(file, { readOnly: true });
    const row = db.prepare("SELECT sql FROM sqlite_schema WHERE name = 'customers'").get() as {
      sql: string;
    };
    const count = db.prepare('SELECT count(*) AS n FROM customers').get() as { n: number };
    db.close();
    expect(row.sql).toMatch(/"name" VARCHAR\(50\) NOT NULL/);
    expect(count.n).toBe(2);
  });

  test('files outside the allowed folder are refused', async ({ page }) => {
    const dialog = await openNewSqliteDialog(page);
    await dialog.getByLabel('File path').fill('/etc/passwd');
    await dialog.getByRole('button', { name: 'Test connection' }).click();
    await expect(dialog.getByRole('alert')).toContainText(/must be inside/);
    await dialog.getByRole('button', { name: 'Cancel' }).click();
  });

  test('a new database file is created when asked', async ({ page }) => {
    const fresh = join(E2E_SQLITE_DIR, 'e2e-new.db');
    rmSync(fresh, { force: true });
    const dialog = await openNewSqliteDialog(page);
    await dialog.getByLabel('File path').fill(fresh);
    await dialog.getByRole('button', { name: 'Test connection' }).click();
    await expect(dialog.getByRole('alert')).toContainText(/does not exist/);
    await dialog.getByLabel('Create the file if it does not exist').check();
    await dialog.getByRole('button', { name: 'Test connection' }).click();
    await expect(dialog.getByText(/Connected: SQLite 3\./)).toBeVisible();
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    rmSync(fresh, { force: true });
  });
});
