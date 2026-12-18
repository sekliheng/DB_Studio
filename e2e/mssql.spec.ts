import { Socket } from 'node:net';
import { expect, test } from '@playwright/test';
import { expand, signInAdmin, treeNode } from './helpers';

// SQL Server is an opt-in container (pnpm db:up:all); the test is skipped when it is not running.
const portOpen = (port: number) =>
  new Promise<boolean>((resolve) => {
    const s = new Socket();
    const done = (ok: boolean) => {
      s.destroy();
      resolve(ok);
    };
    s.setTimeout(1000, () => done(false));
    s.once('error', () => done(false));
    s.connect(port, '127.0.0.1', () => done(true));
  });

test.describe.serial('SQL Server', () => {
  test.beforeAll(async () => {
    test.skip(!(await portOpen(11433)), 'SQL Server container is not running');
  });

  test.beforeEach(async ({ page }) => {
    await signInAdmin(page);
  });

  test('connect, browse schemas, see DDL and open table data', async ({ page }) => {
    await page.getByRole('button', { name: 'New connection' }).first().click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('button', { name: /SQL Server/ }).click();
    await dialog.getByLabel('Connection name').fill('Local MSSQL');
    await dialog.getByLabel('Host').fill('127.0.0.1');
    await dialog.getByLabel('Port').fill('11433');
    await dialog.getByLabel('User name').fill('dbstudio');
    await dialog.getByLabel('Password', { exact: true }).fill('Dbstudio_pw1!');
    await dialog.getByLabel('Database').fill('shop');
    await dialog.getByRole('button', { name: 'Test connection' }).click();
    await expect(dialog.getByText(/Connected: SQL Server 2022/)).toBeVisible();
    await dialog.getByRole('button', { name: 'Save' }).click();
    await expect(dialog).toBeHidden();

    await expand(page, 'Local MSSQL');
    await expand(page, 'shop');
    await expand(page, 'sales');
    await expand(page, 'Tables');
    await treeNode(page, 'orders').click();
    await expect(page.getByTestId('ddl')).toContainText('CREATE TABLE [sales].[orders]');

    await treeNode(page, 'orders').dblclick();
    const grid = page.getByTestId('data-tab').getByRole('grid');
    await expect(grid.getByRole('row')).not.toHaveCount(0);
    await expect(grid.getByRole('columnheader', { name: /order_date/ })).toBeVisible();
  });
});
