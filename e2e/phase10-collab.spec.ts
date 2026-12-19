import { expect, test, type Browser, type Page } from '@playwright/test';
import { signInAdmin, treeNode } from './helpers';

const TEAM = { name: 'Tess Team', email: 'tess@example.com', password: 'a long password' };

const PG = {
  name: 'Team PG',
  engine: 'postgres',
  host: '127.0.0.1',
  port: 15432,
  username: 'dbstudio',
  password: 'dbstudio_pw',
  database: 'dbstudio',
  auditEnabled: true,
};

/** A second person in their own browser, created through an invitation. */
async function invite(admin: Page, browser: Browser): Promise<Page> {
  await admin.getByRole('button', { name: 'Account menu' }).click();
  await admin.getByRole('menuitem', { name: 'Manage users' }).click();
  await admin.getByLabel('E-mail address').fill(TEAM.email);
  await admin.getByRole('button', { name: 'Create invitation' }).click();
  const link = await admin.getByLabel('Invitation link').inputValue();
  expect(link).toContain('/invite#');

  const page = await (await browser.newContext()).newPage();
  await page.goto(link);
  await expect(page.getByLabel('Email')).toHaveValue(TEAM.email);
  await page.getByLabel('Display name').fill(TEAM.name);
  await page.getByLabel('Password').fill(TEAM.password);
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page.getByRole('toolbar', { name: 'Main toolbar' })).toBeVisible();
  return page;
}

test('invite, share a connection and a project, audit, and restore the workspace', async ({
  page,
  browser,
}) => {
  await signInAdmin(page);
  const tess = await invite(page, browser);
  const conn = await (await page.request.post('/api/connections', { data: PG })).json();
  await page.request.post('/api/saved-queries', {
    data: { name: 'Team totals', sql: 'SELECT 1 AS team_total', connectionId: conn.id },
  });
  await page.reload();

  // A project with a member and a shared query.
  await page.getByRole('button', { name: 'Account menu' }).click();
  await page.getByRole('menuitem', { name: 'Projects' }).click();
  await page.getByRole('button', { name: 'New', exact: true }).click();
  await page.getByLabel('Project name').fill('Sales team');
  await page.getByRole('button', { name: 'Create', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Sales team' })).toBeVisible();
  await page.getByLabel('E-mail address').fill(TEAM.email);
  await page.getByRole('button', { name: 'Add member' }).click();
  await expect(page.getByRole('list', { name: 'Members' })).toContainText(TEAM.name);

  await treeNode(page, 'Team PG').click();
  await page.getByRole('button', { name: 'Query', exact: true }).click();
  await page.getByRole('button', { name: 'Share Team totals' }).click();
  await page.getByRole('menuitemradio', { name: 'Sales team' }).click();
  await expect(page.getByRole('button', { name: 'Share Team totals' })).toContainText('Sales team');

  // The connection is shared read-only.
  await treeNode(page, 'Team PG').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Share…' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('E-mail address').fill(TEAM.email);
  await dialog.getByRole('button', { name: 'Share', exact: true }).click();
  await expect(dialog.getByRole('list', { name: 'Shared with' })).toContainText(TEAM.name);
  await page.screenshot({ path: test.info().outputPath('share-dialog.png') });
  await dialog.getByRole('button', { name: 'Close' }).first().click();

  // Tess sees both, may read, and may not write or manage the connection.
  await tess.reload();
  await expect(tess.getByText('Shared with me')).toBeVisible();
  await treeNode(tess, 'Team PG').click({ button: 'right' });
  await expect(tess.getByRole('menuitem', { name: 'New Query' })).toBeVisible();
  await expect(tess.getByRole('menuitem', { name: 'Share…' })).toHaveCount(0);
  await expect(tess.getByRole('menuitem', { name: /Edit/ })).toHaveCount(0);
  await tess.keyboard.press('Escape');
  await treeNode(tess, 'Team PG').click();
  await tess.getByRole('button', { name: 'Query', exact: true }).click();
  await tess.getByRole('button', { name: 'Team totals', exact: true }).click();
  await tess.getByRole('button', { name: 'Run', exact: true }).click();
  await expect(tess.getByText('team_total', { exact: true }).last()).toBeVisible();
  await tess.locator('.view-lines').first().click();
  await tess.keyboard.press('End');
  await tess.keyboard.insertText('; CREATE TABLE shop.tess_was_here (a int)');
  await tess.getByRole('button', { name: 'Run', exact: true }).click();
  await expect(tess.getByText(/connection is read-only/).first()).toBeVisible();

  // Her tabs come back in a new browser.
  await expect
    .poll(async () => JSON.stringify(await (await tess.request.get('/api/workspace')).json()))
    .toContain('tess_was_here');
  const second = await (await browser.newContext()).newPage();
  await second.goto('/login');
  await second.getByLabel('Email').fill(TEAM.email);
  await second.getByLabel('Password').fill(TEAM.password);
  await second.getByRole('button', { name: 'Sign in' }).click();
  await expect(second.getByRole('tab', { name: /Team totals/ })).toBeVisible();

  // The admin finds her statement in the audit log.
  await page.getByRole('button', { name: 'Account menu' }).click();
  await page.getByRole('menuitem', { name: 'Audit log' }).click();
  const log = page.getByRole('table', { name: 'Audit log' });
  await expect(log.getByRole('row', { name: /Tess Team.*team_total/ }).first()).toBeVisible();
  await page.screenshot({ path: test.info().outputPath('audit.png') });

  await page.getByRole('tab', { name: 'Projects' }).click();
  await expect(page.getByRole('list', { name: 'Shared in this project' })).toContainText(
    'Team totals',
  );
  await page.screenshot({ path: test.info().outputPath('projects.png') });
});
