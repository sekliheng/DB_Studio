import { createRequire } from 'node:module';
import type { AxeResults } from 'axe-core';
import { expect, test, type Page } from './app';
import { expand, openApp, treeNode } from './helpers';

const PG = {
  name: 'A11y PG',
  engine: 'postgres',
  host: '127.0.0.1',
  port: 15432,
  username: 'dbstudio',
  password: 'dbstudio_pw',
  database: 'dbstudio',
};

/** WCAG 2 A and AA. Monaco is left out: it has its own accessibility support and roles. */
async function scan(page: Page, where: string) {
  // Colors are measured, so wait until nothing fades in any more.
  await page.evaluate(() =>
    Promise.all(document.getAnimations().map((a) => a.finished.catch(() => null))),
  );
  // axe-core runs in the window itself (the Playwright wrapper needs a second page, which
  // Electron does not offer).
  if (!(await page.evaluate(() => 'axe' in window)))
    await page.addScriptTag({ path: createRequire(import.meta.url).resolve('axe-core') });
  const { violations } = await page.evaluate(() =>
    (window as unknown as { axe: { run: (...a: unknown[]) => Promise<AxeResults> } }).axe.run(
      { exclude: [['.monaco-editor']] },
      { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] } },
    ),
  );
  const found = violations.flatMap((v) =>
    v.nodes.map(
      (n) => `${v.id}: ${n.target.join(' ')} — ${n.any[0]?.message ?? n.all[0]?.message ?? v.help}`,
    ),
  );
  expect.soft(found, where).toEqual([]);
}

for (const theme of ['light', 'dark'] as const)
  test(`main screens have no accessibility violations (${theme})`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
    await openApp(page);
    await page.request.post('/api/connections', { data: { ...PG, name: `${PG.name} ${theme}` } });
    await page.reload();
    await expect(page.getByRole('toolbar', { name: 'Main toolbar' })).toBeVisible();
    await scan(page, 'welcome');

    await expand(page, `${PG.name} ${theme}`);
    await treeNode(page, 'dbstudio').click();
    await page.getByRole('button', { name: 'New Query' }).click();
    await page.locator('.view-lines').first().click();
    await page.keyboard.insertText('SELECT id, name, NULL AS nothing FROM shop.products LIMIT 5');
    await page.getByTestId('query-run').click();
    await expect(page.getByRole('gridcell').first()).toBeVisible();
    await page.getByRole('button', { name: 'History' }).first().click();
    await scan(page, 'query');

    await page.keyboard.press('ControlOrMeta+k');
    await expect(page.getByRole('option').first()).toBeVisible();
    await scan(page, 'palette');
    await page.keyboard.press('Escape');

    await page.keyboard.press('ControlOrMeta+,');
    await expect(page.getByRole('dialog', { name: 'Preferences' })).toBeVisible();
    await scan(page, 'preferences');
    await page.keyboard.press('Escape');

    await page.getByRole('button', { name: 'Connection', exact: true }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await scan(page, 'connection dialog');
    await page.keyboard.press('Escape');

    for (const item of ['Settings', 'Audit log']) {
      await page.getByRole('button', { name: 'Account menu' }).click();
      await page.getByRole('menuitem', { name: item }).click();
      await expect(page.getByRole('menu')).toHaveCount(0);
      await page.waitForLoadState('networkidle');
      await scan(page, item);
    }
  });
