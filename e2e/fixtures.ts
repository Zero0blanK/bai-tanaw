import { test as base, expect, type BrowserContext } from '@playwright/test';
import { adminCredentials, signIn } from './helpers';

// The API rotates the refresh cookie on every use, so a saved storageState goes stale after one test.
// Instead, sign in once per worker and keep that context: every page shares the latest cookie.
// This also keeps the run under the API's sign-in rate limit.
export const test = base.extend<object, { adminContext: BrowserContext }>({
  adminContext: [
    async ({ browser }, use) => {
      const context = await browser.newContext();
      try {
        const page = await context.newPage();
        const { email, password } = adminCredentials();
        await signIn(page, email, password);
        await expect(page).toHaveURL(/\/dashboard/);
        await page.close();
        await use(context);
      } finally {
        await context.close();
      }
    },
    { scope: 'worker' },
  ],
  page: async ({ adminContext }, use) => {
    const page = await adminContext.newPage();
    try {
      await use(page);
    } finally {
      await page.close();
    }
  },
});

export { expect };
