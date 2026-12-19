import { Socket } from 'node:net';
import { expect, test } from '@playwright/test';
import { expand, signInAdmin, treeNode } from './helpers';

// Oracle is an opt-in container (pnpm db:up:all); the test is skipped when it is not running.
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

test.describe.serial('Oracle', () => {
  test.beforeAll(async () => {
    test.skip(!(await portOpen(11521)), 'Oracle container is not running');
  });

  test.beforeEach(async ({ page }) => {
    await signInAdmin(page);
  });

  test('connect with a service name, browse the schema, see DDL and open table data', async ({
    page,
  }) => {
    await page.getByRole('button', { name: 'New connection' }).first().click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('button', { name: /Oracle/ }).click();
    await dialog.getByLabel('Connection name').fill('Local Oracle');
    await dialog.getByLabel('Host').fill('127.0.0.1');
    await dialog.getByLabel('Port').fill('11521');
    await dialog.getByLabel('User name').fill('shop');
    await dialog.getByLabel('Password', { exact: true }).fill('shop_pw');
    await dialog.getByLabel('Service name').fill('FREEPDB1');
    await dialog.getByRole('button', { name: 'Test connection' }).click();
    await expect(dialog.getByText(/Connected: Oracle/)).toBeVisible();
    await dialog.getByRole('button', { name: 'Save' }).click();
    await expect(dialog).toBeHidden();

    await expand(page, 'Local Oracle');
    await expand(page, 'SHOP');
    await expand(page, 'Tables');
    await treeNode(page, 'ORDERS').click();
    await expect(page.getByTestId('ddl')).toContainText('CREATE TABLE "SHOP"."ORDERS"');

    await treeNode(page, 'ORDERS').dblclick();
    const grid = page.getByTestId('data-tab').getByRole('grid');
    await expect(grid.getByRole('columnheader', { name: /ORDER_DATE/ })).toBeVisible();
    await expect(grid.getByRole('gridcell').first()).toBeVisible();
  });

  test('creates a user and drops it', async ({ page }) => {
    await expand(page, 'Local Oracle');
    await treeNode(page, 'Users').click({ button: 'right', position: { x: 40, y: 8 } });
    await page.getByRole('menuitem', { name: 'New User' }).click();
    await page.getByLabel('Name', { exact: true }).fill('DBS_E2E_USER');
    await page.getByLabel('Password', { exact: true }).fill('E2e_secret_1');
    await page.getByRole('button', { name: 'Save' }).click();
    const preview = page.getByRole('dialog');
    await expect(preview.getByTestId('sql-preview')).toContainText('CREATE USER "DBS_E2E_USER"');
    await expect(preview).not.toContainText('E2e_secret_1');
    await preview.getByRole('button', { name: 'Execute' }).click();
    await expect(preview).toBeHidden();

    await treeNode(page, 'Users').getByRole('button', { name: 'Expand' }).click();
    // The new user is a schema too, listed above the Users group.
    // A schema can be expanded, a user cannot.
    const user = page
      .getByRole('treeitem')
      .filter({ has: page.getByText('DBS_E2E_USER', { exact: true }) })
      .filter({ hasNot: page.getByRole('button', { name: /Expand|Collapse/ }) });
    await user.click({ button: 'right', position: { x: 60, y: 8 } });
    await page.getByRole('menuitem', { name: /^Drop/ }).click();
    await expect(preview).toContainText('DROP USER "DBS_E2E_USER"');
    await preview.getByRole('button', { name: 'Execute' }).click();
    await expect(treeNode(page, 'DBS_E2E_USER')).toHaveCount(0);
  });
});
