import type { Page } from '@playwright/test';

/** The seeded admin from the root .env (loaded by playwright.config.ts). */
export function adminCredentials(): { email: string; password: string } {
  const email = process.env.SEED_ADMIN_EMAIL;
  const password = process.env.SEED_ADMIN_PASSWORD;
  if (!email || !password) throw new Error('Set SEED_ADMIN_EMAIL and SEED_ADMIN_PASSWORD in .env (run npm run env:init).');
  return { email, password };
}

export async function signIn(page: Page, email: string, password: string): Promise<void> {
  await page.goto('/login');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
}

/** Targets can't be deleted, so every run gets its own name. */
export function uniqueName(prefix: string): string {
  return `${prefix} e2e ${new Date().toISOString().replace(/[:.]/g, '-')}`;
}

export const VULNBANK_URL = 'http://vulnbank.org';

/** Opens the register dialog, fills it and submits. */
export async function registerTarget(page: Page, name: string, baseUrl: string): Promise<void> {
  await page.goto('/targets');
  await page.getByRole('button', { name: 'Register target' }).click();
  const dialog = page.getByRole('dialog', { name: 'Register a target' });
  await dialog.getByLabel('Name').fill(name);
  await dialog.getByLabel('Base URL').fill(baseUrl);
  await dialog.getByLabel('Authorization note').fill('Playwright e2e: VulnBank is an intentionally vulnerable test app.');
  await dialog.getByRole('button', { name: 'Register target' }).click();
}
