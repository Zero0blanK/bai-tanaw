import { expect, test } from './fixtures';
import { registerTarget, uniqueName, VULNBANK_URL } from './helpers';

test('the signed-in session opens the dashboard', async ({ page }) => {
  await page.goto('/dashboard');
  await expect(page).toHaveURL(/\/dashboard/);
});

test('registers VulnBank as a target and opens its page', async ({ page }) => {
  const name = uniqueName('VulnBank');
  await registerTarget(page, name, VULNBANK_URL);
  await expect(page).toHaveURL(/\/targets\/[^/]+$/);
  await expect(page.getByText(name).first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Run full assessment' })).toBeVisible();
});

test('refuses a host that is not on the allowlist', async ({ page }) => {
  // .invalid is reserved (RFC 2606), so this host is never on the allowlist and never resolves.
  await registerTarget(page, uniqueName('Blocked'), 'http://blocked.invalid');
  await expect(page.getByRole('dialog').getByRole('alert').filter({ hasText: 'not on the assessment allowlist' })).toBeVisible();
  await expect(page).toHaveURL(/\/targets$/);
});
