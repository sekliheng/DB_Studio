import { expect, test, type Page } from '@playwright/test';
import { expand, signInAdmin, treeNode } from './helpers';

async function ensurePgConnection(page: Page) {
  if (await treeNode(page, 'Editor PG').count()) return;
  await page.getByRole('button', { name: 'New connection' }).first().click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: /PostgreSQL/ }).click();
  await dialog.getByLabel('Connection URI').fill('postgres://dbstudio@127.0.0.1:15432/dbstudio');
  await dialog.getByRole('button', { name: 'Fill in' }).click();
  await dialog.getByLabel('Connection name').fill('Editor PG');
  await dialog.getByLabel('Password', { exact: true }).fill('dbstudio_pw');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toBeHidden();
}

/** Open a query tab on the shop schema and replace the editor text. */
async function openEditor(page: Page, sql: string) {
  await ensurePgConnection(page);
  await expand(page, 'Editor PG');
  await expand(page, 'dbstudio');
  await treeNode(page, 'shop').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'New query' }).click();
  await expect(page.getByTestId('query-tab')).toBeVisible();
  await setSql(page, sql);
}

async function setSql(page: Page, sql: string) {
  // Monaco 0.58 uses the EditContext API in Chromium: click the text area, then type.
  await page.locator('.monaco-editor .view-lines').first().click();
  await page.keyboard.press('ControlOrMeta+A');
  await page.keyboard.press('Delete');
  // insertText avoids Monaco's auto-closing brackets and quotes.
  await page.keyboard.insertText(sql);
}

test.describe.serial('Phase 2: SQL editor', () => {
  test.beforeEach(async ({ page }) => {
    await signInAdmin(page);
  });

  test('runs several statements, streams results and shows messages', async ({ page }) => {
    await openEditor(
      page,
      'select id, email from customers order by id limit 25;\nselect count(*) as n from orders;',
    );
    await page.getByTestId('query-run').click();
    await expect(page.getByTestId('result-tab-0')).toContainText('(25)');
    await expect(page.getByTestId('result-tab-1')).toContainText('(1)');
    await expect(
      page.getByRole('grid', { name: 'Result grid' }).getByRole('columnheader').first(),
    ).toHaveText('id');
    await page.getByTestId('results-messages').click();
    await expect(page.getByTestId('messages')).toContainText('25 rows returned');
    await expect(page.getByTestId('messages')).toContainText('Finished: 2 statements, 0 failed');
  });

  test('a failing statement shows the database error and marks the editor', async ({ page }) => {
    await openEditor(page, 'select 1;\nselect no_such_column from customers;');
    await page.keyboard.press('ControlOrMeta+Enter');
    await expect(page.getByTestId('messages')).toContainText('[42703]');
    await expect(page.locator('.monaco-editor .squiggly-error')).toBeVisible();
  });

  test('destructive statements need confirmation with the SQL shown', async ({ page }) => {
    await openEditor(page, 'create temp table scratch (id int);\ndelete from scratch');
    await page.getByTestId('query-run').click();
    const dialog = page.getByRole('dialog', { name: 'Confirm statements' });
    await expect(dialog.getByTestId('sql-preview')).toContainText('delete from scratch');
    await expect(dialog).toContainText('DELETE without WHERE');
    await dialog.getByRole('button', { name: 'Run anyway' }).click();
    await expect(page.getByTestId('messages')).toContainText('0 failed');
  });

  test('transactions stay open per tab until commit or rollback', async ({ page }) => {
    await openEditor(page, 'select 1');
    await page.getByRole('button', { name: 'Begin' }).click();
    await expect(page.getByTestId('tx-state')).toHaveText('Transaction open');
    await page.getByRole('button', { name: 'Rollback' }).click();
    await expect(page.getByTestId('tx-state')).toHaveText('Auto-commit');
  });

  test('a long query can be stopped', async ({ page }) => {
    await openEditor(page, 'select pg_sleep(30)');
    await page.getByTestId('query-run').click();
    await page.getByTestId('query-stop').click();
    await expect(page.getByTestId('messages')).toContainText('Cancelled');
    await expect(page.getByTestId('query-run')).toBeVisible();
  });

  test('visual explain draws the plan tree', async ({ page }) => {
    await openEditor(
      page,
      'select c.email, count(*) from customers c join orders o on o.customer_id = c.id group by c.email',
    );
    await page.getByTestId('query-explain').click();
    const plan = page.getByTestId('plan-view');
    await expect(plan.locator('.react-flow__node').first()).toBeVisible();
    await expect(plan).toContainText(/Hash|Aggregate|Scan/);
  });

  test('parameters are prompted for and bound', async ({ page }) => {
    await openEditor(page, 'select :name as greeting');
    await page.getByTestId('query-run').click();
    await page.getByLabel(':name').fill("O'Hara");
    await page.getByRole('dialog').getByRole('button', { name: 'Run' }).click();
    await expect(page.getByRole('grid', { name: 'Result grid' })).toContainText("O'Hara");
  });

  test('save a query, then find it in history and saved queries', async ({ page }) => {
    await openEditor(page, 'select 42 as answer');
    await page.getByTestId('query-run').click();
    await expect(page.getByRole('grid', { name: 'Result grid' })).toContainText('42');
    await page.getByTestId('query-save').click();
    await page.getByLabel('Name').fill('The answer');
    await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click();
    await expect(page.getByRole('tab', { name: /The answer/ })).toBeVisible();
    await page.getByRole('button', { name: 'History' }).click();
    await expect(page.getByTestId('history-entry').first()).toContainText('select 42 as answer');
    const side = page.getByRole('complementary', { name: 'History' });
    await side.getByRole('button', { name: 'Saved', exact: true }).click();
    await expect(
      page
        .getByRole('complementary', { name: 'Saved' })
        .getByRole('button', { name: 'The answer', exact: true }),
    ).toBeVisible();
  });
});
