import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { expect, test, type Page } from '@playwright/test';
import { E2E_SQLITE_DIR } from '../playwright.config';
import { expand, signInAdmin, treeNode } from './helpers';

// SQLite keeps this suite free of Docker: a source schema and an empty target for the model.
const source = join(E2E_SQLITE_DIR, 'e2e-model-src.db');
const target = join(E2E_SQLITE_DIR, 'e2e-model-dst.db');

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

const tables = (file: string) => {
  const db = new DatabaseSync(file);
  try {
    return (
      db
        .prepare(
          `SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name`,
        )
        .all() as { name: string }[]
    ).map((r) => r.name);
  } finally {
    db.close();
  }
};

test.describe.serial('data modeling and the visual query builder', () => {
  test.beforeAll(() => {
    for (const f of [source, target]) rmSync(f, { force: true });
    const db = new DatabaseSync(source);
    db.exec(`CREATE TABLE customers (id INTEGER PRIMARY KEY, name TEXT NOT NULL, country TEXT);
             CREATE TABLE orders (id INTEGER PRIMARY KEY,
               customer_id INTEGER NOT NULL REFERENCES customers(id), total REAL);
             INSERT INTO customers VALUES (1, 'Ada', 'FR'), (2, 'Bo', 'DE');
             INSERT INTO orders VALUES (1, 1, 10), (2, 1, 5), (3, 2, 7);`);
    db.close();
  });
  test.afterAll(() => {
    for (const f of [source, target]) rmSync(f, { force: true });
  });
  test.beforeEach(async ({ page }) => {
    await signInAdmin(page);
  });

  test('reverse engineers, edits, forward engineers and syncs a model', async ({ page }) => {
    await addSqlite(page, 'Model Src', source);
    await addSqlite(page, 'Model Dst', target);
    await page.reload();
    await expand(page, 'Model Src');
    await treeNode(page, 'main').click({ button: 'right', position: { x: 40, y: 8 } });
    await page.getByRole('menuitem', { name: 'Reverse Engineer to Model…' }).click();

    const wizard = page.getByRole('dialog', { name: 'Reverse Engineer to Model' });
    await wizard.getByRole('button', { name: 'Next' }).click();
    await wizard.getByLabel('Model name').fill('Shop model');
    await wizard.getByRole('button', { name: 'Create model' }).click();

    const designer = page.getByTestId('model-designer');
    await expect(designer.getByTestId('model-entity')).toHaveCount(2);
    await expect(designer.locator('[data-name="orders"]')).toContainText('customer_id');
    await expect(designer.locator('.react-flow__edge')).toHaveCount(1);

    // A new table, renamed in the properties panel, then saved.
    await designer.getByRole('button', { name: 'Table', exact: true }).click();
    await designer.getByLabel('Table name').fill('notes');
    await expect(designer.locator('[data-name="notes"]')).toBeVisible();
    await designer.getByRole('button', { name: 'Save' }).click();
    await expect(designer.getByLabel('Unsaved changes')).toHaveCount(0);

    // Diagram export downloads an image.
    const download = page.waitForEvent('download');
    await designer.getByRole('button', { name: 'Export' }).click();
    await page.getByRole('menuitem', { name: 'PNG image' }).click();
    expect((await download).suggestedFilename()).toBe('Shop model.png');

    // Forward engineering shows the CREATE script, then hands over to model sync.
    await designer.getByRole('button', { name: 'Forward Engineer…' }).click();
    const ddl = page.getByRole('dialog', { name: /Forward engineering/ });
    await expect(ddl.getByTestId('sql-preview')).toContainText('CREATE TABLE "notes"');
    await expect(ddl.getByTestId('sql-preview')).toContainText('REFERENCES "customers"');
    await ddl.getByRole('button', { name: 'Synchronize to Database…' }).click();

    const sync = page.getByRole('dialog', { name: 'Synchronize Model to Database' });
    await expect(sync.getByLabel('Model', { exact: true })).toHaveValue(/.+/);
    await sync.locator('#ms-dst-conn').selectOption({ label: 'Model Dst (sqlite)' });
    await sync.getByRole('button', { name: 'Next' }).click();
    await expect(sync.getByTestId('compare-summary')).toHaveText('3 different, 0 identical');
    await sync.getByRole('button', { name: 'Next' }).click();
    await expect(sync.getByTestId('sql-preview')).toContainText('CREATE TABLE "customers"');
    await sync.getByRole('button', { name: 'Deploy' }).click();
    await expect(sync.getByTestId('job-status')).toHaveText('Done', { timeout: 20_000 });
    expect(tables(target)).toEqual(['customers', 'notes', 'orders']);
  });

  test('builds a join query visually and reads SQL back', async ({ page }) => {
    await expand(page, 'Model Src');
    await treeNode(page, 'main').click({ button: 'right', position: { x: 40, y: 8 } });
    await page.getByRole('menuitem', { name: 'New query' }).click();
    const tab = page.getByTestId('query-tab');
    await tab.getByRole('button', { name: 'Query builder' }).click();
    const builder = tab.getByTestId('query-builder');

    await builder.getByLabel('Add table…').selectOption('orders');
    await expect(builder.locator('[data-name="orders"]')).toContainText('total');
    await builder.getByLabel('Add table…').selectOption('customers');
    // The foreign key becomes a join.
    await expect(builder.locator('.react-flow__edge')).toHaveCount(1);
    await builder.getByLabel('customers.name').check();
    await builder.getByLabel('orders.total').check();
    await builder.getByLabel('Limit').fill('5');
    const editor = tab.locator('.monaco-editor .view-lines').first();
    await expect(editor).toContainText('INNER JOIN "customers"');
    await expect(editor).toContainText('LIMIT 5');

    await tab.getByRole('button', { name: 'Run' }).first().click();
    await expect(tab.getByRole('grid')).toContainText('Ada');

    // SQL → builder: a simple SELECT typed in a new editor opens in the builder. (A fresh tab:
    // Monaco's own key commands such as select-all do not run in headless Chromium.)
    await treeNode(page, 'main').click({ button: 'right', position: { x: 40, y: 8 } });
    await page.getByRole('menuitem', { name: 'New query' }).click();
    const second = page.getByTestId('query-tab');
    await second.locator('.monaco-editor .view-lines').first().click();
    await page.keyboard.insertText(
      'SELECT c.country, COUNT(*) FROM customers c GROUP BY c.country',
    );
    await second.getByRole('button', { name: 'Query builder' }).click();
    const builder2 = second.getByTestId('query-builder');
    await builder2.getByRole('button', { name: 'From SQL' }).click();
    await expect(builder2.getByTestId('builder-table')).toHaveCount(1);
    await expect(builder2.locator('[data-name="c"]')).toContainText('country');
    await expect(builder2.getByRole('tab', { name: /Group by\s*\(1\)/ })).toBeVisible();
  });
});
