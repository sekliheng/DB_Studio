import { expect, type Locator, type Page } from '@playwright/test';

export const ADMIN = {
  name: 'Grace Admin',
  email: 'admin@example.com',
  password: 'correct horse battery',
};

/** Sign in as the admin, creating the account first when the app still needs setup. */
export async function signInAdmin(page: Page): Promise<void> {
  // The admin is shared by all tests: start without the tabs earlier tests saved on the server.
  await page.route('**/api/workspace', (route) =>
    route.request().method() === 'GET'
      ? route.fulfill({ json: { state: null, updatedAt: null } })
      : route.continue(),
  );
  await page.goto('/');
  const toolbar = page.getByRole('toolbar', { name: 'Main toolbar' });
  const setup = page.getByRole('heading', { name: 'Set up DBStudio Web' });
  const login = page.getByRole('button', { name: 'Sign in' });
  // Wait until the app has settled on one of its three entry screens.
  await expect(toolbar.or(setup).or(login)).toBeVisible();
  // The login page shows briefly before the setup check redirects; let requests finish first.
  await page.waitForLoadState('networkidle');
  if (await setup.isVisible()) {
    await page.getByLabel('Display name').fill(ADMIN.name);
    await page.getByLabel('Email').fill(ADMIN.email);
    await page.getByLabel('Password').fill(ADMIN.password);
    await page.getByRole('button', { name: 'Create account' }).click();
  } else if (await login.isVisible()) {
    await page.getByLabel('Email').fill(ADMIN.email);
    await page.getByLabel('Password').fill(ADMIN.password);
    await page.getByRole('button', { name: 'Sign in' }).click();
  }
  await expect(page.getByRole('toolbar', { name: 'Main toolbar' })).toBeVisible();
}

/** A navigator row by its exact label. */
export function treeNode(page: Page, label: string): Locator {
  return page
    .getByRole('treeitem')
    .filter({ has: page.getByText(label, { exact: true }) })
    .first();
}

export async function expand(page: Page, label: string): Promise<Locator> {
  const node = treeNode(page, label);
  await node.getByRole('button', { name: 'Expand' }).click();
  await expect(node).toHaveAttribute('aria-expanded', 'true');
  return node;
}
