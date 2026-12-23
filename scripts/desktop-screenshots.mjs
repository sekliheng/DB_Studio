// Screenshots of the desktop app (TreeDB) in light and dark mode, for docs/screenshots.
// Needs the staged app (`pnpm desktop:bundle`) and the Postgres test container (`pnpm db:up`).
//   node scripts/desktop-screenshots.mjs [out-dir]
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { _electron as electron } from '@playwright/test';

const root = resolve(import.meta.dirname, '..');
const out = resolve(process.argv[2] ?? join(root, 'docs/screenshots/rebrand-desktop'));
mkdirSync(out, { recursive: true });

const node = (page, label) =>
  page
    .getByRole('treeitem')
    .filter({ has: page.getByText(label, { exact: true }) })
    .first();
const expand = async (page, label) => {
  const n = node(page, label);
  if ((await n.getAttribute('aria-expanded')) !== 'true')
    await n.getByRole('button', { name: 'Expand' }).click();
  await page.waitForTimeout(400);
};
const settle = (page) => page.waitForTimeout(700);

async function addPg(page, name, production) {
  await page.getByRole('button', { name: 'New connection' }).first().click();
  const d = page.getByRole('dialog');
  await d.getByRole('button', { name: /PostgreSQL/ }).click();
  await d.getByLabel('Connection URI').fill('postgres://dbstudio@127.0.0.1:15432/dbstudio');
  await d.getByRole('button', { name: 'Fill in' }).click();
  await d.getByLabel('Connection name').fill(name);
  await d.getByLabel('Password', { exact: true }).fill('dbstudio_pw');
  if (production) await d.getByLabel(/^Production connection/).check();
  await d.getByRole('button', { name: 'Save' }).click();
  await d.waitFor({ state: 'hidden' });
}

async function openQuery(page, conn, sql, waitResult = true) {
  await expand(page, conn);
  await expand(page, 'dbstudio');
  await node(page, 'shop').click({ button: 'right', position: { x: 40, y: 8 } });
  await page.getByRole('menuitem', { name: 'New query' }).click();
  await page.getByTestId('query-tab').last().waitFor();
  await page.locator('.monaco-editor .view-lines').last().click();
  await page.keyboard.press('ControlOrMeta+A');
  await page.keyboard.press('Delete');
  await page.keyboard.insertText(sql);
  await page.keyboard.press('ControlOrMeta+Enter');
  if (waitResult) await page.getByTestId('result-tab-0').last().waitFor({ timeout: 15_000 });
}

async function shots(theme) {
  const userData = mkdtempSync(join(tmpdir(), 'treedb-shots-'));
  const app = await electron.launch({
    args: [join(root, 'apps/desktop/build/app'), `--user-data-dir=${userData}`],
  });
  let page;
  for (;;) {
    page = app.windows().find((w) => w.url().startsWith('http://127.0.0.1'));
    if (page) break;
    await new Promise((r) => setTimeout(r, 200));
  }
  await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows().forEach((w) => w.setContentSize(1440, 900)),
  );
  await page.getByRole('toolbar', { name: 'Main toolbar' }).waitFor({ timeout: 30_000 });
  await page.evaluate((t) => {
    localStorage.setItem('dbs-settings', JSON.stringify({ state: { theme: t }, version: 2 }));
  }, theme);
  await page.reload();
  await page.getByRole('toolbar', { name: 'Main toolbar' }).waitFor();
  const shot = async (name, fn) => {
    try {
      await fn();
      await settle(page);
      await page.screenshot({ path: join(out, `${name}-${theme}.png`) });
      console.log(`${name}-${theme}.png`);
    } catch (e) {
      console.error(`${name}-${theme}: ${e.message.split('\n')[0]}`);
    } finally {
      await page.keyboard.press('Escape').catch(() => undefined);
    }
  };

  await addPg(page, 'Shop (dev)', false);
  await addPg(page, 'Shop (production)', true);

  await shot('workspace', async () => {
    await openQuery(
      page,
      'Shop (dev)',
      'SELECT id, sku, name, price, stock\nFROM products\nWHERE price > 10\nORDER BY price DESC;',
    );
    await expand(page, 'shop');
    await page.getByRole('gridcell').nth(6).click();
    await node(page, 'shop').click({ position: { x: 40, y: 8 } });
  });

  await shot('table-designer', async () => {
    await expand(page, 'shop');
    await expand(page, 'Tables');
    await node(page, 'products').click({ button: 'right', position: { x: 40, y: 8 } });
    await page
      .getByRole('menuitem', { name: /^Design/ })
      .first()
      .click();
    await page.getByTestId('designer').waitFor();
  });

  await shot('drop-confirmation', async () => {
    await node(page, 'audit_log').click({ button: 'right', position: { x: 40, y: 8 } });
    await page.getByRole('menuitem', { name: /^Drop/ }).first().click();
    await page.getByRole('dialog').waitFor();
  });

  await shot('er-diagram', async () => {
    await page.keyboard.press('Escape');
    await node(page, 'shop').click({ button: 'right', position: { x: 40, y: 8 } });
    await page.getByRole('menuitem', { name: 'Reverse Engineer to Model…' }).click();
    const wizard = page.getByRole('dialog', { name: 'Reverse Engineer to Model' });
    await wizard.getByRole('button', { name: 'Next' }).click();
    await wizard.getByLabel('Model name').fill(`Shop model ${theme}`);
    await wizard.getByRole('button', { name: 'Create model' }).click();
    await page.getByTestId('model-designer').waitFor();
    await page.getByTestId('model-entity').first().click();
  });

  await shot('production', async () => {
    // Collapse the dev connection so the navigator's "shop" is the production one.
    await node(page, 'Shop (dev)').getByRole('button', { name: 'Collapse' }).click();
    // Matches no rows, but still asks for confirmation on a production connection.
    await openQuery(page, 'Shop (production)', 'DELETE FROM products WHERE false;', false);
    // Production statements ask for confirmation first (striped band in the dialog).
    await page
      .getByRole('dialog')
      .waitFor({ timeout: 10_000 })
      .catch(() => undefined);
  });

  await app.close();
  rmSync(userData, { recursive: true, force: true });
}

await shots('light');
await shots('dark');
