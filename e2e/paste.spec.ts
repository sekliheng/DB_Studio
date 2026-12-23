import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pg from 'pg';
import {
  _electron as electron,
  expect,
  test,
  type ElectronApplication,
  type Page,
} from '@playwright/test';

/** Pasting into query result cells in the desktop app (the bug fixed in v2.0.0). */
const APP_DIR = join(import.meta.dirname, '../apps/desktop/build/app');
const PG = 'postgres://dbstudio:dbstudio_pw@127.0.0.1:15432/dbstudio';

let app: ElectronApplication;
let page: Page;
let userData: string;

async function sql(text: string) {
  const c = new pg.Client(PG);
  await c.connect();
  try {
    return await c.query(text);
  } finally {
    await c.end();
  }
}

/** Put text on the system clipboard, as another app (a text editor, Excel) would. */
const setClipboard = (text: string) =>
  app.evaluate(({ clipboard }, t) => clipboard.writeText(t), text);

/**
 * Edit › Paste from the application menu: on macOS this is exactly what ⌘V does, because Electron
 * routes the key equivalent through the menu's `paste` role.
 */
const menuPaste = () =>
  app.evaluate(({ Menu, BrowserWindow }) => {
    const find = (items: Electron.MenuItem[]): Electron.MenuItem | undefined => {
      for (const i of items) {
        if (i.role === 'paste') return i;
        const sub = i.submenu && find(i.submenu.items);
        if (sub) return sub;
      }
    };
    const item = find(Menu.getApplicationMenu()!.items);
    if (!item) throw new Error('The application menu has no Paste item');
    const win = BrowserWindow.getAllWindows().find((w) =>
      w.webContents.getURL().startsWith('http'),
    );
    win!.webContents.paste();
    return item.accelerator ?? 'CmdOrCtrl+V';
  });

async function runQuery(text: string) {
  const editor = page.locator('.monaco-editor .view-lines').first();
  await editor.click();
  await page.keyboard.press('ControlOrMeta+A');
  await page.keyboard.press('Delete');
  await page.keyboard.insertText(text);
  await page.keyboard.press('ControlOrMeta+Enter');
  await expect(page.getByTestId('result-tab-0')).toBeVisible();
}

const grid = () => page.getByRole('grid').last();
const cell = (row: number, col: number) =>
  grid()
    .getByRole('row')
    .nth(row + 1)
    .getByRole('gridcell')
    .nth(col);

test.beforeAll(async () => {
  await sql(`DROP TABLE IF EXISTS shop.paste_e2e;
    CREATE TABLE shop.paste_e2e (id int PRIMARY KEY, name text, qty int, note text);
    INSERT INTO shop.paste_e2e VALUES (1, 'one', 10, 'a'), (2, 'two', 20, 'b'), (3, 'three', 30, 'c');`);
  userData = mkdtempSync(join(tmpdir(), 'treedb-paste-'));
  app = await electron.launch({ args: [APP_DIR, `--user-data-dir=${userData}`] });
  for (;;) {
    const w = app.windows().find((x) => x.url().startsWith('http://127.0.0.1'));
    if (w) {
      page = w;
      break;
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  await page.getByRole('button', { name: 'New connection' }).first().click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: /PostgreSQL/ }).click();
  await dialog.getByLabel('Connection URI').fill('postgres://dbstudio@127.0.0.1:15432/dbstudio');
  await dialog.getByRole('button', { name: 'Fill in' }).click();
  await dialog.getByLabel('Connection name').fill('Paste PG');
  await dialog.getByLabel('Password', { exact: true }).fill('dbstudio_pw');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toBeHidden();
  const node = (label: string) =>
    page
      .getByRole('treeitem')
      .filter({ has: page.getByText(label, { exact: true }) })
      .first();
  await node('Paste PG').getByRole('button', { name: 'Expand' }).click();
  await node('dbstudio').getByRole('button', { name: 'Expand' }).click();
  await node('shop').click({ button: 'right', position: { x: 40, y: 8 } });
  await page.getByRole('menuitem', { name: 'New query' }).click();
  await expect(page.getByTestId('query-tab')).toBeVisible();
});

test.afterAll(async () => {
  await app?.close();
  rmSync(userData, { recursive: true, force: true });
  await sql('DROP TABLE IF EXISTS shop.paste_e2e');
});

test.describe.serial('paste into query result cells', () => {
  test('the Edit menu has Paste bound to Cmd/Ctrl+V', async () => {
    expect(await menuPaste()).toBe('CommandOrControl+V');
  });

  test('pastes into a selected cell without opening the editor first', async () => {
    await runQuery('SELECT * FROM paste_e2e ORDER BY id');
    await cell(0, 1).click();
    await setClipboard('uno');
    await menuPaste();
    // The result switches to editing and the value waits as a pending (amber) change.
    await expect(cell(0, 1)).toHaveText('uno');
    await expect(cell(0, 1)).toHaveClass(/bg-amber/);
    await expect(page.getByRole('button', { name: /^Apply/ })).toContainText('1');
  });

  test('pastes at the cursor while editing a cell', async () => {
    await cell(1, 1).dblclick();
    const input = grid().getByRole('textbox');
    await expect(input).toBeFocused();
    await input.evaluate((el: HTMLInputElement) =>
      el.setSelectionRange(el.value.length, el.value.length),
    );
    await setClipboard('-pasted');
    await menuPaste();
    await expect(input).toHaveValue('two-pasted');
    await input.press('Enter');
    await expect(cell(1, 1)).toHaveText('two-pasted');
  });

  test('pastes a block from a spreadsheet and adds rows past the end when asked', async () => {
    await cell(2, 1).click();
    await setClipboard('drei\t33\r\n"vier\tquoted"\t44\r\n');
    await menuPaste();
    const confirm = page.getByRole('dialog', { name: 'Add rows?' });
    await expect(confirm).toContainText('1');
    await confirm.getByRole('button', { name: 'Add rows' }).click();
    await expect(cell(2, 1)).toHaveText('drei');
    await expect(cell(2, 2)).toHaveText('33');
    await expect(cell(3, 1)).toHaveText('vier\tquoted');
    await expect(cell(3, 2)).toHaveText('44');
  });

  test('marks values that do not fit the column and leaves them out', async () => {
    await cell(0, 2).click();
    await setClipboard('lots');
    await menuPaste();
    await expect(cell(0, 2)).toHaveAttribute('data-paste-error', /number/);
    await expect(cell(0, 2)).toHaveText('10');
  });

  test('undo takes back the whole multi-cell paste in one step', async () => {
    await grid().focus();
    await page.keyboard.press('ControlOrMeta+Z');
    await expect(grid().getByRole('row')).toHaveCount(4);
    await expect(cell(2, 1)).toHaveText('three');
    await expect(cell(1, 1)).toHaveText('two-pasted');
  });

  test('Apply previews UPDATE statements and saves them', async () => {
    await page.getByRole('button', { name: /^Apply/ }).click();
    const preview = page.getByTestId('sql-preview');
    await expect(preview).toContainText('UPDATE');
    await expect(preview).toContainText("'uno'");
    await expect(preview).toContainText("'two-pasted'");
    await page
      .getByRole('dialog')
      .getByRole('button', { name: /Apply|Execute|Save/ })
      .click();
    await expect
      .poll(async () => (await sql('SELECT name FROM shop.paste_e2e ORDER BY id')).rows)
      .toEqual([{ name: 'uno' }, { name: 'two-pasted' }, { name: 'three' }]);
  });

  test('a read-only result says why instead of ignoring the paste', async () => {
    await runQuery('SELECT count(*) AS n FROM paste_e2e');
    await expect(page.getByTestId('result-tab-0')).toContainText('Read-only');
    await cell(0, 0).click();
    await setClipboard('5');
    await menuPaste();
    await expect(page.getByText(/This result is read-only/).first()).toBeVisible();
  });
});
