import { expect, test } from '@playwright/test';
import { signInAdmin } from './helpers';

const PG = {
  name: 'UX PG',
  engine: 'postgres',
  host: '127.0.0.1',
  port: 15432,
  username: 'dbstudio',
  password: 'dbstudio_pw',
  database: 'dbstudio',
};

test('command palette, shortcuts and display preferences', async ({ page }) => {
  await signInAdmin(page);
  await page.request.post('/api/connections', { data: PG });
  await page.reload();
  await expect(page.getByRole('toolbar', { name: 'Main toolbar' })).toBeVisible();

  // Palette: open a query on the connection, with the keyboard only.
  await page.keyboard.press('ControlOrMeta+k');
  const search = page.getByRole('combobox', { name: /Search commands/ });
  await search.fill('UX PG');
  await expect(page.getByRole('option').first()).toContainText('UX PG');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('query-tab')).toBeVisible();

  // It wins over Monaco's own Ctrl+K, and lists the commands of the open tab.
  await page.locator('.view-lines').first().click();
  await page.keyboard.insertText(
    "select timestamp '2026-03-09 14:05:07' as at_time, null as nothing",
  );
  await page.keyboard.press('ControlOrMeta+k');
  await search.fill('format sql');
  await page.keyboard.press('Enter');
  await expect(page.locator('.view-lines').first()).toContainText('SELECT');
  await page.keyboard.press('F5');
  const cell = page.getByRole('gridcell');
  await expect(cell.first()).toContainText('2026-03-09');
  const height = async () => (await cell.first().boundingBox())!.height;
  const before = await height();

  // Preferences apply at once.
  await page.keyboard.press('ControlOrMeta+,');
  const prefs = page.getByRole('dialog', { name: 'Preferences' });
  await prefs.getByLabel('Dates in grids').selectOption('dd.MM.yyyy HH:mm:ss');
  await prefs.getByLabel('Show NULL as').fill('<none>');
  await prefs.getByLabel('Grid row height').selectOption('comfortable');
  await prefs.getByLabel('Font size').selectOption('16');

  // A key that is taken is refused; a free one is added.
  await prefs.getByRole('button', { name: 'Add a shortcut for Format SQL' }).click();
  await page.keyboard.press('F5');
  await expect(prefs.getByRole('alert')).toContainText('already used for “Run selection or all”');
  await page.keyboard.press('F9');
  await expect(prefs.getByRole('button', { name: 'Remove F9 from Format SQL' })).toBeVisible();
  await page.screenshot({ path: 'test-results/preferences.png' });
  // Escape stops recording first, and closes the dialog only after that.
  await prefs.getByRole('button', { name: 'Add a shortcut for Save' }).click();
  await page.keyboard.press('Escape');
  await expect(prefs).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(prefs).toBeHidden();

  await expect(cell.first()).toHaveText('09.03.2026 14:05:07');
  await expect(cell.nth(1)).toHaveText('<none>');
  expect(await height()).toBeGreaterThan(before);

  await page.keyboard.press('ControlOrMeta+k');
  await page.screenshot({ path: 'test-results/palette.png' });
  await page.keyboard.press('Escape');

  // The new shortcut, then closing the tab.
  await page.locator('.view-lines').first().click();
  await page.keyboard.press('ControlOrMeta+End');
  await page.keyboard.insertText(';select 2');
  await page.keyboard.press('F9');
  await expect(page.locator('.view-lines').first()).toContainText('SELECT 2');
  await page.keyboard.press('Alt+w');
  await expect(page.getByTestId('query-tab')).toHaveCount(0);
});
