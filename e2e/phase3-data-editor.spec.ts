import { expect, test, type Page } from '@playwright/test';
import { expand, signInAdmin, treeNode } from './helpers';
import { dropDataTables, resetDataTables, withPg } from './fixtures';

async function ensurePgConnection(page: Page) {
  if (await treeNode(page, 'Data PG').count()) return;
  await page.getByRole('button', { name: 'New connection' }).first().click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: /PostgreSQL/ }).click();
  await dialog.getByLabel('Connection URI').fill('postgres://dbstudio@127.0.0.1:15432/dbstudio');
  await dialog.getByRole('button', { name: 'Fill in' }).click();
  await dialog.getByLabel('Connection name').fill('Data PG');
  await dialog.getByLabel('Password', { exact: true }).fill('dbstudio_pw');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toBeHidden();
}

/** Expand navigator nodes that are still collapsed. */
async function expandPath(page: Page, labels: string[]) {
  for (const label of labels) {
    const node = treeNode(page, label);
    if ((await node.getAttribute('aria-expanded')) !== 'true') await expand(page, label);
  }
}

/** Open the data tab of a table in schema shop by double-clicking it in the navigator. */
async function openTable(page: Page, table: string) {
  await ensurePgConnection(page);
  await expandPath(page, ['Data PG', 'dbstudio', 'shop', 'Tables']);
  await treeNode(page, table).dblclick();
  await expect(page.getByTestId('data-tab')).toBeVisible();
  await expect(grid(page).getByRole('row').nth(1)).toBeVisible();
}

// The data grid is labelled with its table name; result and lookup grids have other labels.
const grid = (page: Page) => page.getByTestId('data-tab').getByRole('grid');

function cell(page: Page, row: number, col: number) {
  // aria-rowindex counts the header row as 1.
  return grid(page)
    .locator(`[role="row"][aria-rowindex="${row + 2}"]`)
    .locator(`[role="gridcell"][aria-colindex="${col + 1}"]`);
}

const sqlPreview = (page: Page) => page.getByTestId('sql-preview');

test.describe.serial('Phase 3: data viewer / editor', () => {
  test.beforeAll(async () => {
    await resetDataTables();
  });
  test.afterAll(async () => {
    await dropDataTables();
  });
  test.beforeEach(async ({ page }) => {
    await signInAdmin(page);
  });

  test('opens a table with paging, sorting, filtering and a row count', async ({ page }) => {
    await openTable(page, 'e2e_people');
    await expect(cell(page, 0, 1)).toHaveText('Person 01');

    // Sort by name descending: click the header twice.
    const header = grid(page).getByRole('columnheader', { name: /^name/ });
    await header.click();
    await header.click();
    await expect(cell(page, 0, 1)).toHaveText('Person 30');

    // Page size 100 holds all 30 rows; count on demand.
    await page.getByRole('button', { name: 'Count rows' }).click();
    await expect(page.getByTestId('row-count')).toHaveText('30 rows in total');

    // Filter: name contains "person 1" (case-insensitive) -> 10..19.
    await page.getByRole('button', { name: 'Filter' }).click();
    const builder = page.getByTestId('filter-builder');
    await builder.getByRole('button', { name: 'Condition' }).click();
    const cond = builder.getByTestId('filter-condition');
    await cond.getByLabel('Column').selectOption('name');
    await cond.getByLabel('Operator').selectOption('contains');
    await cond.getByLabel('Value').fill('person 1');
    await builder.getByRole('button', { name: 'Apply filter' }).click();
    await expect(cell(page, 0, 1)).toHaveText('Person 19');
    await expect(grid(page)).toHaveAttribute('aria-rowcount', '11');

    // Raw WHERE replaces it.
    await builder.getByRole('button', { name: 'Clear' }).click();
    await builder.getByRole('tab', { name: 'SQL WHERE' }).click();
    await builder.getByLabel('WHERE condition').fill('id <= 3');
    await builder.getByRole('button', { name: 'Apply filter' }).click();
    await expect(grid(page)).toHaveAttribute('aria-rowcount', '4');
  });

  test('edits cells and adds a row, previews the SQL, then applies', async ({ page }) => {
    await openTable(page, 'e2e_people');
    // Sort and filter are remembered on the tab; reset them.
    const builder = page.getByTestId('filter-builder');
    if (await builder.isVisible()) await builder.getByRole('button', { name: 'Clear' }).click();
    await expect(grid(page)).toHaveAttribute('aria-rowcount', '31');

    // Find the row of Person 02 regardless of sort order.
    await page.getByRole('button', { name: 'Find' }).click();
    await page.getByRole('textbox', { name: 'Find' }).fill('p2@example.com');
    await page.getByRole('textbox', { name: 'Find' }).press('Enter');
    await expect(page.getByTestId('find-count')).toHaveText('1 of 1');
    await page.getByRole('textbox', { name: 'Find' }).press('Escape');

    // The focused cell is the email; type to replace it, Enter commits.
    await page.keyboard.type('two@example.com');
    await page.keyboard.press('Enter');
    await expect(grid(page).getByText('two@example.com')).toBeVisible();

    // Add a row and fill it in.
    await page.getByRole('button', { name: 'Add row' }).click();
    await page.keyboard.type('31');
    await page.keyboard.press('Tab');
    await page.keyboard.type('New Person');
    await page.keyboard.press('Enter');

    await page.getByRole('button', { name: /^Apply/ }).click();
    await expect(sqlPreview(page)).toContainText(
      "UPDATE shop.e2e_people SET email = 'two@example.com' WHERE id = 2;",
    );
    await expect(sqlPreview(page)).toContainText(
      "INSERT INTO shop.e2e_people (id, name) VALUES (31, 'New Person');",
    );
    await page.getByRole('dialog').getByRole('button', { name: 'Apply' }).click();
    await expect(page.getByText('Changes applied (2 rows affected)')).toBeVisible();

    const rows = await withPg((c) =>
      c.query(
        'SELECT id, name, email, active FROM shop.e2e_people WHERE id IN (2, 31) ORDER BY id',
      ),
    );
    expect(rows.rows).toEqual([
      { id: 2, name: 'Person 02', email: 'two@example.com', active: true },
      { id: 31, name: 'New Person', email: null, active: true },
    ]);
  });

  test('deleting rows needs confirmation with the DELETE shown', async ({ page }) => {
    await openTable(page, 'e2e_people');
    await page.getByRole('button', { name: 'Find' }).click();
    await page.getByRole('textbox', { name: 'Find' }).fill('New Person');
    await page.getByRole('textbox', { name: 'Find' }).press('Enter');
    await page.getByRole('textbox', { name: 'Find' }).press('Escape');
    await page.getByRole('button', { name: 'Delete rows' }).click();
    await expect(grid(page).locator('.data-deleted')).toHaveCount(1);

    await page.getByRole('button', { name: /^Apply/ }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByRole('alert')).toContainText('1 row will be deleted.');
    await expect(sqlPreview(page)).toContainText('DELETE FROM shop.e2e_people WHERE id = 31;');
    // Cancel keeps the pending delete; nothing is executed.
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    expect(
      (await withPg((c) => c.query('SELECT 1 FROM shop.e2e_people WHERE id = 31'))).rowCount,
    ).toBe(1);

    await page.getByRole('button', { name: /^Apply/ }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Apply' }).click();
    await expect(page.getByText('Changes applied (1 row affected)')).toBeVisible();
    expect(
      (await withPg((c) => c.query('SELECT 1 FROM shop.e2e_people WHERE id = 31'))).rowCount,
    ).toBe(0);
  });

  test('form view edits one record; FK lookup picks a referenced value', async ({ page }) => {
    await openTable(page, 'e2e_people');
    await cell(page, 0, 0).click();
    await page.getByRole('radio', { name: 'Form view' }).click();
    const form = page.getByTestId('form-view');
    await expect(form).toContainText('Record 1 of');
    const id = await form.getByLabel('id', { exact: true }).inputValue();

    await form.getByLabel('notes').fill('from the form');
    await form.getByLabel('notes').press('Enter');
    // FK lookup: pick the first category.
    await form.getByRole('button', { name: 'Choose from referenced table…' }).click();
    const lookup = page.getByRole('dialog');
    await expect(lookup).toContainText('Choose a value from categories');
    await lookup.getByRole('gridcell').first().click();
    await lookup.getByRole('button', { name: 'Use value' }).click();
    await expect(form.getByLabel('category_id')).not.toHaveValue('');

    await page.keyboard.press('ControlOrMeta+S');
    await expect(sqlPreview(page)).toContainText(`notes = 'from the form'`);
    await page.getByRole('dialog').getByRole('button', { name: 'Apply' }).click();
    await expect(page.getByText('Changes applied (1 row affected)')).toBeVisible();
    const r = await withPg((c) =>
      c.query('SELECT notes, category_id FROM shop.e2e_people WHERE id = $1', [Number(id)]),
    );
    expect(r.rows[0].notes).toBe('from the form');
    expect(r.rows[0].category_id).not.toBeNull();
    await page.getByRole('radio', { name: 'Grid view' }).click();
  });

  test('tables without a primary key are read-only', async ({ page }) => {
    await openTable(page, 'e2e_nopk');
    await expect(page.getByRole('note')).toContainText('has no primary key');
    await expect(page.getByRole('button', { name: 'Add row' })).toHaveCount(0);
  });

  test('closing a tab with unsaved edits asks first', async ({ page }) => {
    await openTable(page, 'e2e_people');
    await cell(page, 0, 5).click();
    await page.keyboard.type('unsaved');
    await page.keyboard.press('Enter');
    const tab = page.getByRole('tab', { name: /e2e_people/ });
    await tab.getByTestId('close-tab').click();
    await expect(page.getByRole('dialog')).toContainText('Discard unsaved changes?');
    await page.getByRole('button', { name: 'Discard and close' }).click();
    await expect(tab).toHaveCount(0);
  });

  test('copies rows as INSERT statements and pastes from a spreadsheet', async ({ page }) => {
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
    await openTable(page, 'e2e_people');
    await page.getByRole('button', { name: /^Filter/ }).click();
    const builder = page.getByTestId('filter-builder');
    await builder.getByRole('tab', { name: 'SQL WHERE' }).click();
    await builder.getByLabel('WHERE condition').fill('id = 5');
    await builder.getByRole('button', { name: 'Apply filter' }).click();
    await expect(grid(page)).toHaveAttribute('aria-rowcount', '2');

    await cell(page, 0, 0).click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Copy as' }).hover();
    await page.getByRole('menuitem', { name: 'INSERT statements' }).click();
    await expect(page.getByText('Copied to the clipboard')).toBeVisible();
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    expect(copied).toBe(
      "INSERT INTO shop.e2e_people (id, name, email, category_id, active, notes) VALUES (5, 'Person 05', 'p5@example.com', NULL, TRUE, NULL);",
    );

    // Paste two spreadsheet cells into name + email of that row.
    await cell(page, 0, 1).click();
    await grid(page).evaluate((el) => {
      const data = new DataTransfer();
      data.setData('text/plain', 'Pasted Name\tpasted@example.com\n');
      el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true }));
    });
    await expect(cell(page, 0, 1)).toHaveText('Pasted Name');
    await expect(cell(page, 0, 2)).toHaveText('pasted@example.com');
    await page.getByRole('button', { name: 'Discard' }).click();
    await expect(cell(page, 0, 1)).toHaveText('Person 05');
    await builder.getByRole('button', { name: 'Clear' }).click();
  });

  test('hides, reorders and pins columns', async ({ page }) => {
    await openTable(page, 'e2e_people');
    await page.getByRole('button', { name: 'Columns' }).click();
    await page.getByLabel('Show email').uncheck();
    await page.getByRole('button', { name: 'Pin column' }).last().click(); // notes
    await page.keyboard.press('Escape');
    const headers = grid(page).getByRole('columnheader');
    await expect(headers.first()).toHaveText('notes');
    await expect(grid(page).getByRole('columnheader', { name: 'email' })).toHaveCount(0);
    await page.getByRole('button', { name: /^Columns/ }).click();
    await page.getByRole('button', { name: 'Reset' }).click();
    await page.keyboard.press('Escape');
    await expect(headers.first()).toHaveText('id');
  });

  test('pages through the 1,000,000-row table', async ({ page }) => {
    await openTable(page, 'big_events');
    await expect(page.getByTestId('data-footer')).toContainText('Rows 1–500');
    await page.getByRole('button', { name: 'Next page' }).click();
    await expect(page.getByTestId('data-footer')).toContainText('Rows 501–1,000');
    await expect(cell(page, 0, 0)).toHaveText('501');
  });

  test('Cmd/Ctrl+V while editing a cell inserts at the cursor; read-only grids say why', async ({
    page,
  }) => {
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
    await openTable(page, 'e2e_people');
    await cell(page, 0, 1).dblclick();
    const input = grid(page).getByRole('textbox');
    await expect(input).toBeFocused();
    await input.evaluate((el: HTMLInputElement) =>
      el.setSelectionRange(el.value.length, el.value.length),
    );
    await page.evaluate(() => navigator.clipboard.writeText(' (pasted)'));
    await page.keyboard.press('ControlOrMeta+V');
    await expect(input).toHaveValue('Person 01 (pasted)');
    await input.press('Escape');
    await expect(cell(page, 0, 1)).toHaveText('Person 01');

    await openTable(page, 'e2e_nopk');
    await cell(page, 0, 0).click();
    await page.keyboard.press('ControlOrMeta+V');
    await expect(page.getByText(/^Read-only: this table has no primary key/).last()).toBeVisible();
    await cell(page, 0, 0).click({ button: 'right' });
    await expect(page.getByRole('menuitem', { name: 'Paste' })).toBeDisabled();
    await page.keyboard.press('Escape');
  });

  test('edits the result of a single-table SELECT in the SQL editor', async ({ page }) => {
    await ensurePgConnection(page);
    await expandPath(page, ['Data PG', 'dbstudio']);
    await treeNode(page, 'shop').click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'New query' }).click();
    await page.locator('.monaco-editor .view-lines').first().click();
    await page.keyboard.insertText('select id, name from e2e_people where id <= 3 order by id');
    await page.getByTestId('query-run').click();
    await expect(page.getByTestId('result-tab-0')).toContainText('(3)');

    await page.getByTestId('result-edit').click();
    const g = page.getByRole('grid', { name: 'e2e_people' });
    // Editing turns on once the table's key is known.
    await expect(page.getByRole('button', { name: 'Add row' })).toBeVisible();
    await g.locator('[role="row"][aria-rowindex="2"] [aria-colindex="2"]').dblclick();
    await page.keyboard.press('ControlOrMeta+A');
    await page.keyboard.type('Edited in editor');
    await page.keyboard.press('Enter');
    await page.getByRole('button', { name: /^Apply/ }).click();
    await expect(sqlPreview(page)).toContainText(
      "UPDATE shop.e2e_people SET name = 'Edited in editor' WHERE id = 1;",
    );
    await page.getByRole('dialog').getByRole('button', { name: 'Apply' }).click();
    // The SELECT runs again and shows the stored value.
    await expect(page.getByRole('grid', { name: 'Result grid' })).toContainText('Edited in editor');
    const r = await withPg((c) => c.query('SELECT name FROM shop.e2e_people WHERE id = 1'));
    expect(r.rows[0].name).toBe('Edited in editor');
  });
});
