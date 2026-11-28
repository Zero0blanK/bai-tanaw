import { expect, test } from './fixtures';
import { registerTarget, uniqueName, VULNBANK_URL } from './helpers';

// Launches real scans (HTTP check, DNS, OpenAPI, Nmap, ZAP spider) against the public VulnBank site.
// Off by default: run it only on purpose, with E2E_RUN_SCAN=1.
test.skip(process.env.E2E_RUN_SCAN !== '1', 'Set E2E_RUN_SCAN=1 to scan VulnBank for real.');

test('runs the full assessment on VulnBank to the end', async ({ page }) => {
  test.setTimeout(30 * 60_000); // TOOL_TIMEOUT_MS allows 15 minutes per tool
  await registerTarget(page, uniqueName('VulnBank scan'), VULNBANK_URL);
  await expect(page).toHaveURL(/\/targets\/[^/]+$/);

  await page.getByRole('button', { name: 'Run full assessment' }).click();
  await expect(page.getByRole('button', { name: 'Assessment running' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Run again' })).toBeVisible({ timeout: 25 * 60_000 });
  await expect(page.getByRole('list', { name: 'Assessment steps' })).toBeVisible();
});
