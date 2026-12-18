import { expect, test } from '@playwright/test';
import { expand, signInAdmin, treeNode } from './helpers';

// These tests talk to the Docker test databases (pnpm db:up).
test.describe.serial('Phase 1: connections & navigator', () => {
  test.beforeEach(async ({ page }) => {
    await signInAdmin(page);
  });

  test('create a PostgreSQL connection, test it, browse to a table and see its DDL', async ({
    page,
  }) => {
    await page
      .getByRole('toolbar', { name: 'Main toolbar' })
      .getByRole('button', { name: 'Connection' })
      .click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('button', { name: /PostgreSQL/ }).click();
    await dialog.getByLabel('Connection name').fill('Local PG');
    await dialog.getByLabel('Host').fill('127.0.0.1');
    await dialog.getByLabel('Port').fill('15432');
    await dialog.getByLabel('User name').fill('dbstudio');
    await dialog.getByLabel('Password', { exact: true }).fill('dbstudio_pw');
    await dialog.getByLabel('Database').fill('dbstudio');
    await dialog.getByRole('button', { name: 'Test connection' }).click();
    await expect(dialog.getByText(/Connected: .*PostgreSQL 16/)).toBeVisible();
    await dialog.getByRole('button', { name: 'Save' }).click();
    await expect(dialog).toBeHidden();

    await expand(page, 'Local PG');
    await expand(page, 'dbstudio');
    await expand(page, 'shop');
    await expand(page, 'Tables');
    await treeNode(page, 'customers').click();
    await expect(page.getByTestId('info-object-name')).toHaveText('customers');
    await expect(page.getByTestId('ddl')).toContainText('CREATE TABLE');
    await expect(page.getByTestId('ddl')).toContainText('PRIMARY KEY');

    // Connection info shows the live server version.
    await treeNode(page, 'Local PG').click();
    await expect(page.getByTestId('connection-info')).toContainText('16.');
    await expect(page.getByTestId('status-connection')).toContainText('Local PG');
  });

  test('object list view shows tables with row counts and switches modes', async ({ page }) => {
    for (const label of ['Local PG', 'dbstudio', 'shop']) await expand(page, label);
    await treeNode(page, 'Tables').dblclick();
    const table = page.getByTestId('object-table');
    await expect(table.getByRole('row').filter({ hasText: 'order_items' })).toBeVisible();
    await page.getByLabel('Filter objects').fill('cust');
    await expect(table.getByRole('row')).toHaveCount(2);
    await page.getByRole('radio', { name: 'Icons' }).click();
    await expect(page.getByRole('button', { name: 'customers' })).toBeVisible();
  });

  test('a MySQL connection from a pasted URI lists its objects', async ({ page }) => {
    await page.getByRole('button', { name: 'New connection' }).first().click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('button', { name: /^MySQL/ }).click();
    await dialog.getByLabel('Connection URI').fill('mysql://dbstudio@127.0.0.1:13306/shop');
    await dialog.getByRole('button', { name: 'Fill in' }).click();
    await expect(dialog.getByLabel('Host')).toHaveValue('127.0.0.1');
    await dialog.getByLabel('Connection name').fill('Local MySQL');
    await dialog.getByLabel('Password', { exact: true }).fill('dbstudio_pw');
    await dialog.getByRole('button', { name: 'Save' }).click();
    await expect(dialog).toBeHidden();

    await expand(page, 'Local MySQL');
    const shop = treeNode(page, 'shop').last();
    await shop.getByRole('button', { name: 'Expand' }).click();
    await expect(
      page
        .getByRole('treeitem')
        .filter({ hasText: /^Views/ })
        .last(),
    ).toBeVisible();
  });

  test('a blocked host is refused by the network policy', async ({ page }) => {
    await page.getByRole('button', { name: 'New connection' }).first().click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('button', { name: /PostgreSQL/ }).click();
    await dialog.getByLabel('Host').fill('169.254.169.254');
    await dialog.getByLabel('User name').fill('x');
    await dialog.getByRole('button', { name: 'Test connection' }).click();
    await expect(dialog.getByRole('alert')).toContainText(/blocked/i);
    await dialog.getByRole('button', { name: 'Cancel' }).click();
  });

  test('deleting a connection asks for confirmation', async ({ page }) => {
    const node = treeNode(page, 'Local MySQL');
    await node.click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Delete connection' }).click();
    const confirm = page.getByRole('dialog');
    await expect(confirm).toContainText('Local MySQL');
    await confirm.getByRole('button', { name: 'Cancel' }).click();
    await expect(node).toBeVisible();

    await node.click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Delete connection' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click();
    await expect(treeNode(page, 'Local MySQL')).toHaveCount(0);
  });
});
