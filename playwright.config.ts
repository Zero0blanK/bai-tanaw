// Playwright end-to-end tests for the Bai-Tanaw web app (docs/setup.md, section 9).
// They drive the running dev stack (npm run dev) and need Postgres, Redis and ZAP up (npm run infra:up).
import { existsSync } from 'node:fs';
import { defineConfig, devices } from '@playwright/test';

if (existsSync('.env')) process.loadEnvFile('.env');

const WEB_URL = process.env.WEB_URL ?? 'http://localhost:3000';

export default defineConfig({
  testDir: 'e2e',
  // One worker: the tests share one signed-in admin context (e2e/fixtures.ts) and the API rate-limits sign-ins.
  workers: 1,
  fullyParallel: false,
  forbidOnly: Boolean(process.env.CI),
  retries: 0,
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    ...devices['Desktop Chrome'],
    baseURL: WEB_URL,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [{ name: 'chromium' }],
  webServer: {
    command: 'npm run dev',
    url: WEB_URL,
    reuseExistingServer: true,
    timeout: 120_000,
  },
});
