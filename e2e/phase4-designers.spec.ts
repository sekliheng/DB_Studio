import { expect, test, type Page } from '@playwright/test';
import { expand, signInAdmin, treeNode } from './helpers';
import { withPg } from './fixtures';

// Objects are created in schema public (the shop schema's table list is asserted elsewhere).
const cleanup = () =>
  withPg((c) =>
    c.query(`
      DROP VIEW IF EXISTS public.e2e_designed_v;
      DROP TABLE IF EXISTS public.e2e_designed;
      DROP FUNCTION IF EXISTS public.e2e_double(integer);
      DROP ROLE IF EXISTS e2e_designer_role;
    `),
  );

async function ensureConnection(page: Page) {
  if (await treeNode(page, 'Design PG').count()) return;
  await page.getByRole('button', { name: 'New connection' }).first().click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: /PostgreSQL/ }).click();
  await dialog.getByLabel('Connection URI').fill('postgres://dbstudio@127.0.0.1:15432/dbstudio');
  await dialog.getByRole('button', { name: 'Fill in' }).click();
  await dialog.getByLabel('Connection name').fill('Design PG');
  await dialog.getByLabel('Password', { exact: true }).fill('dbstudio_pw');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toBeHidden();
}

async function expandPath(page: Page, labels: string[]) {
  for (const label of labels) {
    const node = treeNode(page, label);
    if ((await node.getAttribute('aria-expanded')) !== 'true') await expand(page, label);
  }
}

async function contextMenu(page: Page, label: string, item: string | RegExp) {
  await treeNode(page, label).click({ button: 'right', position: { x: 40, y: 8 } });
  await page.getByRole('menuitem', { name: item }).click();
}

const designer = (page: Page) => page.getByTestId('designer');

/** Replace the designer's Monaco text (wait for focus: the editor mounts with its tab). */
async function setEditor(page: Page, text: string) {
  const editor = designer(page).locator('.monaco-editor');
  await editor.locator('.view-lines').click();
  await expect(editor).toHaveClass(/focused/);
  // Select with Shift+navigation: macOS headless Chromium does not deliver Cmd+A to Monaco.
  for (const key of ['PageUp', 'Home', 'Shift+PageDown', 'Shift+End', 'Delete'])
    await page.keyboard.press(key);
  await page.keyboard.insertText(text);
  await expect(editor.locator('.view-lines')).toContainText(text.slice(0, 12));
}
const preview = (page: Page) => page.getByTestId('sql-preview');

async function saveAndExecute(page: Page, expectSql: RegExp, opts: { destructive?: boolean } = {}) {
  await designer(page).getByRole('button', { name: 'Save' }).click();
  await expect(preview(page)).toContainText(expectSql);
  const dialog = page.getByRole('dialog');
  await dialog
    .getByRole('button', { name: opts.destructive ? 'Execute (destructive)' : 'Execute' })
    .click();
  await expect(dialog).toBeHidden();
}

test.describe.serial('Phase 4: designers', () => {
  test.beforeAll(cleanup);
  test.afterAll(cleanup);
  test.beforeEach(async ({ page }) => {
    await signInAdmin(page);
    await ensureConnection(page);
    await expandPath(page, ['Design PG', 'dbstudio']);
  });

  test('creates a table with the table designer, then alters it', async ({ page }) => {
    await contextMenu(page, 'public', 'New Table');
    const d = designer(page);
    await d.getByLabel('Table name').fill('e2e_designed');
    await d.getByRole('button', { name: 'Add' }).click();
    const fields = d.getByRole('table', { name: 'Fields' });
    await fields.getByLabel('Name').last().fill('title');
    await fields.getByLabel('Type').last().fill('varchar');
    await fields.getByLabel('Length').last().fill('80');

    // The SQL Preview tab shows the statement before anything runs.
    await d.getByRole('tab', { name: 'SQL Preview' }).click();
    await expect(d.getByTestId('designer-sql')).toContainText(
      /CREATE TABLE "?public"?\."?e2e_designed"?[\s\S]*"?title"? varchar\(80\)/,
    );
    await saveAndExecute(page, /CREATE TABLE/);
    const exists = await withPg((c) =>
      c.query(`SELECT 1 FROM information_schema.tables WHERE table_name = 'e2e_designed'`),
    );
    expect(exists.rowCount).toBe(1);

    // The tab now designs the saved table: add an index and rename a column.
    await expect(page.getByRole('tab', { name: /public\.e2e_designed/ })).toBeVisible();
    await d.getByRole('tab', { name: 'Fields' }).click();
    await d.getByRole('table', { name: 'Fields' }).getByLabel('Name').last().fill('heading');
    await d.getByRole('tab', { name: 'Indexes' }).click();
    await d.getByRole('button', { name: 'Add' }).click();
    await d.getByRole('table', { name: 'Indexes' }).getByLabel('Columns').fill('heading');
    await saveAndExecute(page, /RENAME COLUMN "?title"? TO "?heading"?[\s\S]*CREATE INDEX/);
    const cols = await withPg((c) =>
      c.query(
        `SELECT column_name FROM information_schema.columns WHERE table_name = 'e2e_designed' ORDER BY ordinal_position`,
      ),
    );
    expect(cols.rows.map((r) => r.column_name)).toEqual(['id', 'heading']);
  });

  test('designs a view and a function', async ({ page }) => {
    await expandPath(page, ['public']);
    await contextMenu(page, 'Views', 'New View');
    const d = designer(page);
    await setEditor(page, 'SELECT id, heading FROM public.e2e_designed');
    await d.getByRole('tab', { name: 'General' }).click();
    await d.getByLabel('View name').fill('e2e_designed_v');
    await saveAndExecute(page, /CREATE (OR REPLACE )?VIEW "?public"?\."?e2e_designed_v"?/);

    await contextMenu(page, 'Functions', 'New Function');
    await d.getByRole('tab', { name: 'General' }).click();
    await d.getByLabel('Routine name').fill('e2e_double');
    await d.getByRole('button', { name: 'Add' }).click();
    await d.getByLabel('Parameter name').fill('x');
    await d.getByRole('tab', { name: 'Body' }).click();
    await setEditor(page, 'SELECT x * 2');
    await saveAndExecute(page, /CREATE (OR REPLACE )?FUNCTION "?public"?\."?e2e_double"?/);
    const r = await withPg((c) => c.query('SELECT public.e2e_double(21) AS v'));
    expect(r.rows[0].v).toBe(42);
  });

  test('creates a role and grants privileges with the matrix', async ({ page }) => {
    await contextMenu(page, 'Users', 'New User');
    const d = designer(page);
    await d.getByLabel('Name', { exact: true }).fill('e2e_designer_role');
    await d.getByLabel('Password').fill('Pw_e2e_secret');
    await d.getByRole('button', { name: 'Save' }).click();
    // The new password never appears in the preview.
    await expect(preview(page)).toContainText(/CREATE ROLE "?e2e_designer_role"?/);
    await expect(preview(page)).not.toContainText('Pw_e2e_secret');
    await page.getByRole('dialog').getByRole('button', { name: 'Execute' }).click();
    await expect(page.getByRole('dialog')).toBeHidden();

    await d.getByRole('tab', { name: 'Privileges' }).click();
    await d.getByLabel('Schema').fill('public');
    await d.getByLabel('Object').fill('e2e_designed');
    await d.getByRole('button', { name: 'Add target' }).click();
    await d.getByLabel('public.e2e_designed SELECT').check();
    await saveAndExecute(
      page,
      /GRANT SELECT ON TABLE "?public"?\."?e2e_designed"? TO "?e2e_designer_role"?/,
    );
    const g = await withPg((c) =>
      c.query(
        `SELECT privilege_type FROM information_schema.role_table_grants WHERE grantee = 'e2e_designer_role'`,
      ),
    );
    expect(g.rows.map((r) => r.privilege_type)).toEqual(['SELECT']);
  });

  test('drop asks for confirmation and shows the SQL', async ({ page }) => {
    await expandPath(page, ['public', 'Views']);
    await contextMenu(page, 'e2e_designed_v', /^Drop View/);
    await expect(preview(page)).toContainText(/DROP VIEW "?public"?\."?e2e_designed_v"?/);
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByRole('alert')).toContainText('cannot be undone');
    // Cancel first: nothing happens.
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    const still = await withPg((c) =>
      c.query(`SELECT 1 FROM information_schema.views WHERE table_name = 'e2e_designed_v'`),
    );
    expect(still.rowCount).toBe(1);

    await contextMenu(page, 'e2e_designed_v', /^Drop View/);
    await page.getByRole('dialog').getByRole('button', { name: 'Execute (destructive)' }).click();
    await expect(page.getByRole('dialog')).toBeHidden();
    await expect(treeNode(page, 'e2e_designed_v')).toHaveCount(0);
  });
});
