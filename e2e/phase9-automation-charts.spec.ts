import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { expect, test, type Page } from '@playwright/test';
import { E2E_SQLITE_DIR } from '../playwright.config';
import { withPg } from './fixtures';
import { signInAdmin, treeNode } from './helpers';

const file = join(E2E_SQLITE_DIR, 'e2e-phase9.db');

async function addConnection(page: Page, data: Record<string, unknown>) {
  const res = await page.request.post('/api/connections', { data });
  expect(res.status()).toBe(201);
}

/** Type SQL into an empty editor. */
async function typeSql(page: Page, scope: ReturnType<Page['locator']>, sql: string) {
  await scope.locator('.monaco-editor .view-lines').first().click();
  await page.keyboard.insertText(sql);
}

const toolbar = (page: Page) => page.getByRole('toolbar', { name: 'Main toolbar' });

test.describe.serial('automation, generator, monitor, charts', () => {
  test.beforeAll(() => {
    rmSync(file, { force: true });
    const db = new DatabaseSync(file);
    db.exec(`CREATE TABLE sales (id INTEGER PRIMARY KEY, region TEXT NOT NULL, amount REAL NOT NULL);
             INSERT INTO sales (region, amount) VALUES
               ('North', 10), ('South', 25), ('North', 5), ('East', 12), ('West', 8);
             CREATE TABLE log (note TEXT);`);
    db.close();
  });
  test.afterAll(async () => {
    rmSync(file, { force: true });
    await withPg((c) =>
      c.query('DROP TABLE IF EXISTS shop.e2e_gen_child, shop.e2e_gen_parent'),
    ).catch(() => undefined);
  });
  test.beforeEach(async ({ page }) => {
    await signInAdmin(page);
  });

  test('makes a chart, shows it on a dashboard and filters it', async ({ page }, info) => {
    await addConnection(page, { name: 'Charts DB', engine: 'sqlite', filePath: file });
    await page.reload();
    await toolbar(page).getByRole('button', { name: 'Charts' }).click();
    await page.getByRole('button', { name: 'New Chart' }).click();
    await page.getByLabel('Name', { exact: true }).fill('Sales by region');
    await page.locator('#chart-conn').selectOption({ label: 'Charts DB (sqlite)' });
    await typeSql(
      page,
      page.locator('aside').filter({ has: page.getByLabel('Chart type') }),
      'SELECT region, amount FROM sales WHERE :region IS NULL OR region = :region',
    );
    await page.getByRole('button', { name: 'Run', exact: true }).click();
    await page.getByLabel('Category / X axis').selectOption('region');
    await page.getByRole('checkbox', { name: 'amount' }).check();
    await page.getByLabel('Combine rows with the same category').selectOption('sum');
    const chart = page.getByRole('img', { name: 'Sales by region' });
    await expect(chart.locator('canvas, svg').first()).toBeVisible();
    await expect(page.getByRole('table', { name: 'Chart data' }).getByRole('row')).toHaveCount(6);
    await page.waitForTimeout(800); // entry animation
    await page.screenshot({ path: info.outputPath('chart.png') });
    await page.getByRole('button', { name: 'Save chart' }).click();
    await expect(page.getByText('Chart saved')).toBeVisible();

    // A KPI card from the same table.
    await toolbar(page).getByRole('button', { name: 'Charts' }).click();
    await page.getByRole('button', { name: 'New Chart' }).click();
    await page.getByLabel('Name', { exact: true }).fill('Total');
    await page.locator('#chart-conn').selectOption({ label: 'Charts DB (sqlite)' });
    await typeSql(
      page,
      page.locator('aside').filter({ has: page.getByLabel('Chart type') }),
      'SELECT SUM(amount) AS total FROM sales WHERE :region IS NULL OR region = :region',
    );
    await page.getByRole('button', { name: 'Run', exact: true }).click();
    await page.getByLabel('Chart type').selectOption('kpi');
    await page.getByRole('checkbox', { name: 'total' }).check();
    await expect(page.getByTestId('kpi-value')).toHaveText('60');
    await page.getByRole('button', { name: 'Save chart' }).click();

    await toolbar(page).getByRole('button', { name: 'Charts' }).click();
    await page.getByRole('button', { name: 'New Dashboard' }).click();
    await page.getByRole('button', { name: 'Edit', exact: true }).click();
    await page.getByLabel('Name', { exact: true }).fill('Sales board');
    await page.getByLabel('Add chart…').selectOption({ label: 'Sales by region' });
    await page.getByLabel('Add chart…').selectOption({ label: 'Total' });
    await page.getByRole('button', { name: 'Add filter' }).click();
    await page.getByLabel('name', { exact: true }).fill('region');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByTestId('dashboard-item')).toHaveCount(2);
    await expect(page.getByTestId('kpi-value')).toHaveText('60');
    await page.waitForTimeout(800);
    await page.screenshot({ path: info.outputPath('dashboard.png') });

    await page.getByLabel('region', { exact: true }).fill('North');
    await page.getByLabel('region', { exact: true }).press('Enter');
    await expect(page.getByTestId('kpi-value')).toHaveText('15');
    await page.getByRole('button', { name: 'Show Sales by region as a table' }).click();
    const table = page.getByRole('table', { name: 'Sales by region' });
    await expect(table.getByRole('row')).toHaveCount(3);
  });

  test('saves an automation with a risky step, runs it and shows the history', async ({ page }) => {
    await toolbar(page).getByRole('button', { name: 'Automation' }).click();
    await page.getByRole('button', { name: 'New Automation' }).click();
    const dialog = page.getByRole('dialog', { name: 'New automation' });
    await dialog.getByLabel('Name', { exact: true }).fill('Nightly cleanup');
    await dialog.getByRole('button', { name: 'Add SQL step' }).click();
    await dialog.locator('#step-0-conn').selectOption({ label: 'Charts DB (sqlite)' });
    await typeSql(
      page,
      dialog.getByTestId('automation-step'),
      "DELETE FROM log; INSERT INTO log VALUES ('ran')",
    );
    await dialog.getByLabel('On a schedule').check();
    await expect(dialog.getByText('Next runs:')).toBeVisible();
    await dialog.getByRole('button', { name: 'Save', exact: true }).click();
    // DELETE without WHERE is confirmed once, when saving.
    await page.getByRole('button', { name: 'Confirm and save' }).click();
    const row = page.getByTestId('automation-row').filter({ hasText: 'Nightly cleanup' });
    await expect(row).toContainText('0 2 * * *');
    await row.getByRole('button', { name: 'Run now' }).click();
    await expect(page.getByTestId('automation-run')).toHaveCount(1);
    const progress = page.getByTestId('job-progress').getByTestId('job-status');
    await expect(progress).toHaveText('Done', { timeout: 20_000 });
    const db = new DatabaseSync(file);
    expect(db.prepare('SELECT note FROM log').all()).toEqual([{ note: 'ran' }]);
    db.close();
  });

  test('generates rows for related tables', async ({ page }) => {
    await withPg((c) =>
      c.query(`DROP TABLE IF EXISTS shop.e2e_gen_child, shop.e2e_gen_parent;
        CREATE TABLE shop.e2e_gen_parent (id int PRIMARY KEY, email text NOT NULL UNIQUE);
        CREATE TABLE shop.e2e_gen_child (id serial PRIMARY KEY,
          parent_id int NOT NULL REFERENCES shop.e2e_gen_parent(id), city text)`),
    );
    await addConnection(page, {
      name: 'Phase9 PG',
      engine: 'postgres',
      host: '127.0.0.1',
      port: 15432,
      username: 'dbstudio',
      password: 'dbstudio_pw',
      database: 'dbstudio',
    });
    await page.reload();
    await toolbar(page).getByRole('button', { name: 'Tools' }).click();
    await page.getByRole('menuitem', { name: 'Data Generator…' }).click();
    const wizard = page.getByRole('dialog', { name: 'Data Generator' });
    await wizard.locator('#gen-conn').selectOption({ label: 'Phase9 PG (postgres)' });
    await wizard.locator('#gen-db').selectOption('dbstudio');
    await wizard.locator('#gen-schema').selectOption('shop');
    await wizard.getByLabel('e2e_gen_child').check();
    await wizard.getByLabel('e2e_gen_parent').check();
    await wizard.getByRole('button', { name: 'Next' }).click();
    await expect(wizard.getByRole('button', { name: /^1\. e2e_gen_parent/ })).toBeVisible();
    await wizard.getByLabel('Rows for e2e_gen_parent').fill('25');
    await wizard.getByRole('button', { name: 'Next' }).click();
    await expect(wizard.getByRole('table', { name: 'Sample rows of e2e_gen_child' })).toBeVisible();
    await wizard.getByRole('button', { name: 'Next' }).click();
    await expect(wizard.getByTestId('sql-preview')).toContainText('INSERT INTO');
    await wizard.getByRole('button', { name: 'Generate' }).click();
    await expect(wizard.getByTestId('job-status')).toHaveText('Done', { timeout: 20_000 });
    const { rows } = await withPg((c) =>
      c.query('SELECT count(DISTINCT email)::int AS n FROM shop.e2e_gen_parent'),
    );
    expect(rows[0].n).toBe(25);
  });

  test('monitors the server and ends a session after a preview', async ({ page }, info) => {
    await treeNode(page, 'Phase9 PG').click({ button: 'right', position: { x: 40, y: 8 } });
    await page.getByRole('menuitem', { name: 'Server Monitor' }).click();
    const victim = withPg(async (c) => {
      c.on('error', () => undefined);
      await c.query("SET application_name = 'e2e-victim'");
      await c.query('SELECT pg_sleep(60)');
    }).then(
      () => 'finished',
      () => 'killed',
    );
    await page.getByLabel('Filter sessions').fill('e2e-victim');
    await page.getByRole('button', { name: 'Refresh', exact: true }).click();
    const row = page.getByTestId('process-row');
    await expect(row).toHaveCount(1, { timeout: 10_000 });
    await row.getByRole('button', { name: /^End session/ }).click();
    const preview = page.getByRole('dialog');
    await expect(preview).toContainText('pg_terminate_backend');
    await preview.getByRole('button', { name: 'Execute' }).click();
    expect(await victim).toBe('killed');
    await expect(row).toHaveCount(0, { timeout: 10_000 });

    await page.getByRole('tab', { name: 'Status' }).click();
    await expect(page.getByRole('img', { name: 'Sessions over time' })).toBeVisible();
    await page.waitForTimeout(7000); // a few samples
    await page.screenshot({ path: info.outputPath('monitor.png') });
    await page.getByRole('tab', { name: 'Variables' }).click();
    await page.getByLabel('Filter variables').fill('work_mem');
    await expect(page.getByText('work_mem', { exact: true })).toBeVisible();
  });
});
