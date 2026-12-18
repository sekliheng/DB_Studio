import { expect, test, type Page } from '@playwright/test';

const ADMIN = {
  name: 'Grace Admin',
  email: 'admin@example.com',
  password: 'correct horse battery',
};
const DEV = { name: 'Alan Dev', email: 'dev@example.com', password: 'another long password' };

async function openUserMenu(page: Page) {
  await page.getByRole('button', { name: 'Account menu' }).click();
}

async function signOut(page: Page) {
  await openUserMenu(page);
  await page.getByRole('menuitem', { name: 'Sign out' }).click();
  await expect(page).toHaveURL(/\/login$/);
}

test.describe.serial('Phase 0 foundation', () => {
  test('first visit runs setup; first account becomes admin', async ({ page }) => {
    await page.goto('/');
    await expect(page).toHaveURL(/\/register$/);
    await expect(page.getByRole('heading', { name: 'Set up DBStudio Web' })).toBeVisible();

    await page.getByLabel('Display name').fill(ADMIN.name);
    await page.getByLabel('Email').fill(ADMIN.email);
    await page.getByLabel('Password').fill(ADMIN.password);
    await page.getByRole('button', { name: 'Create account' }).click();

    await expect(page.getByRole('toolbar', { name: 'Main toolbar' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Welcome to DBStudio Web' })).toBeVisible();
    await expect(page.getByText('Admin', { exact: true })).toBeVisible();
    await expect(page.getByTestId('server-status')).toHaveAttribute('data-status', 'open');
  });

  test('sign out, rejected login shows error, sign in works', async ({ page }) => {
    await page.goto('/login');
    await page.getByLabel('Email').fill(ADMIN.email);
    await page.getByLabel('Password').fill('wrong password');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page.getByRole('alert')).toHaveText('Invalid email or password');

    await page.getByLabel('Password').fill(ADMIN.password);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page.getByRole('toolbar', { name: 'Main toolbar' })).toBeVisible();
    await signOut(page);
    await page.goto('/');
    await expect(page).toHaveURL(/\/login$/);
  });

  test('theme and open tabs survive a reload', async ({ page }) => {
    await page.goto('/login');
    await page.getByLabel('Email').fill(ADMIN.email);
    await page.getByLabel('Password').fill(ADMIN.password);
    await page.getByRole('button', { name: 'Sign in' }).click();

    await openUserMenu(page);
    await page.getByRole('menuitemradio', { name: 'Dark' }).click();
    await expect(page.locator('html')).toHaveClass(/dark/);

    await openUserMenu(page);
    await page.getByRole('menuitem', { name: 'Manage users' }).click();
    await expect(page.getByRole('tab', { name: /Users/ })).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByRole('cell', { name: ADMIN.email })).toBeVisible();

    await page.reload();
    await expect(page.locator('html')).toHaveClass(/dark/);
    await expect(page.getByRole('tab', { name: /Users/ })).toHaveAttribute('aria-selected', 'true');

    await page
      .getByRole('tab', { name: /Users/ })
      .getByRole('button', { name: 'Close tab' })
      .click();
    await expect(page.getByRole('tab', { name: /Users/ })).toHaveCount(0);
    await signOut(page);
  });

  test('second account is a developer without user management', async ({ page }) => {
    await page.goto('/register');
    await expect(page.getByRole('heading', { name: 'Create account' })).toBeVisible();
    await page.getByLabel('Display name').fill(DEV.name);
    await page.getByLabel('Email').fill(DEV.email);
    await page.getByLabel('Password').fill(DEV.password);
    await page.getByRole('button', { name: 'Create account' }).click();

    await expect(page.getByText('Developer', { exact: true })).toBeVisible();
    await openUserMenu(page);
    await expect(page.getByRole('menuitem', { name: 'Manage users' })).toHaveCount(0);
    await page.keyboard.press('Escape');
    await signOut(page);
  });

  test('admin can change another user role', async ({ page }) => {
    await page.goto('/login');
    await page.getByLabel('Email').fill(ADMIN.email);
    await page.getByLabel('Password').fill(ADMIN.password);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await openUserMenu(page);
    await page.getByRole('menuitem', { name: 'Manage users' }).click();

    const select = page.getByLabel(`Role ${DEV.email}`);
    await select.selectOption('viewer');
    await expect(select).toHaveValue('viewer');
    await page.reload();
    await expect(page.getByLabel(`Role ${DEV.email}`)).toHaveValue('viewer');
    // Admins cannot demote themselves.
    await expect(page.getByLabel(`Role ${ADMIN.email}`)).toBeDisabled();
  });
});
