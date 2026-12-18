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
});
