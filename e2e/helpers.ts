import { expect, type Locator, type Page } from '@playwright/test';

/**
 * Start a test from a clean main window: no tabs or settings left by earlier tests (they share one
 * app and its local admin), then the workspace with the main toolbar.
 */
export async function openApp(page: Page): Promise<void> {
  await page.route('**/api/workspace', (route) =>
    route.request().method() === 'GET'
      ? route.fulfill({ json: { state: null, updatedAt: null } })
      : route.continue(),
  );
  await page.evaluate(() => {
    localStorage.clear();
    sessionStorage.clear();
  });
  await page.goto('/');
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
