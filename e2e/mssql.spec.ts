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

  test('creates a login with database access and drops it', async ({ page }) => {
    await expand(page, 'Local MSSQL');
    await treeNode(page, 'Users').click({ button: 'right', position: { x: 40, y: 8 } });
    await page.getByRole('menuitem', { name: 'New User' }).click();
    await page.getByLabel('Name', { exact: true }).fill('dbs_e2e_login');
    await page.getByLabel('Password', { exact: true }).fill('E2e_secret_1!');
    await page.getByRole('tab', { name: 'Member of' }).click();
    await page.getByRole('textbox', { name: 'Add database' }).fill('shop');
    await page.getByRole('button', { name: 'Add database' }).click();
    await page.getByLabel('Roles in shop').fill('db_datareader, db_datawriter');
    await page.getByRole('button', { name: 'Save' }).click();
    const preview = page.getByRole('dialog');
    await expect(preview.getByTestId('sql-preview')).toContainText('CREATE LOGIN [dbs_e2e_login]');
    await expect(preview.getByTestId('sql-preview')).toContainText('db_datawriter');
    await expect(preview).not.toContainText('E2e_secret_1!');
    await preview.getByRole('button', { name: 'Execute' }).click();
    await expect(preview).toBeHidden();
    await page.getByRole('tab', { name: 'Privileges' }).click();
    // SQL Server grants CONNECT SQL to the login and CONNECT to its database user.
    await expect(page.getByTestId('grant-row')).toHaveCount(2);
    await expect(page.getByTestId('grant-row').last()).toContainText('shop');

    // Taking the database away drops the login's user there, so it asks first.
    await page.getByRole('tab', { name: 'Member of' }).click();
    await page.getByRole('button', { name: 'Remove access to shop' }).click();
    await page.getByRole('button', { name: 'Save' }).click();
    await expect(preview).toContainText('DROP USER [dbs_e2e_login]');
    await preview.getByRole('button', { name: 'Execute' }).click();
    await expect(preview).toBeHidden();

    await treeNode(page, 'Users').getByRole('button', { name: 'Expand' }).click();
    await treeNode(page, 'dbs_e2e_login').click({ button: 'right', position: { x: 40, y: 8 } });
    await page.getByRole('menuitem', { name: /^Drop/ }).click();
    await expect(preview).toContainText('DROP LOGIN [dbs_e2e_login]');
    await preview.getByRole('button', { name: 'Execute' }).click();
    await expect(treeNode(page, 'dbs_e2e_login')).toHaveCount(0);
  });
});
