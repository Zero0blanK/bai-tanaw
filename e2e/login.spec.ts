import { expect, test } from '@playwright/test';
import { adminCredentials, signIn } from './helpers';

test('a wrong password shows an error and stays on sign-in', async ({ page }) => {
  const { email } = adminCredentials();
  await signIn(page, email, 'not-the-password-1A!');
  await expect(page.getByRole('alert').filter({ hasText: 'Invalid email or password' })).toBeVisible();
  await expect(page).toHaveURL(/\/login/);
});

test('signed-out visitors are sent to sign-in', async ({ page }) => {
  await page.goto('/dashboard');
  await expect(page).toHaveURL(/\/login/);
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
});
