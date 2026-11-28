// Validates every environment variable the worker needs at startup.

import { parseAllowedHosts } from '@tanaw/shared';
import { z } from 'zod';

const bool = z.enum(['true', 'false']).default('false').transform((v) => v === 'true');

const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  DATABASE_URL: z.string().min(1),
  REDIS_URL: z.string().min(1).default('redis://localhost:6379'),
  WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(10).default(2),

  ASSESSMENT_ALLOWED_HOSTS: z.string().default(''),

  NMAP_BIN: z.string().default('nmap'),
  /** When set, Nmap runs in this Docker image (`docker run --rm`) instead of NMAP_BIN, e.g. tanaw-nmap:local. */
  NMAP_DOCKER_IMAGE: z
    .string()
    .regex(/^[a-z0-9][a-z0-9._/:-]{0,199}$/, 'must be a Docker image name like tanaw-nmap:local')
    .optional(),
  NMAP_DEFAULT_PORTS: z.string().default('80,443'),
  TOOL_TIMEOUT_MS: z.coerce.number().int().min(1000).default(900_000),
  ZAP_API_URL: z.url().default('http://localhost:8090'),
  ZAP_API_KEY: z.string().optional(),
  ZAP_ACTIVE_SCAN_ENABLED: bool,
  /** Upper bound for one ZAP spider run, in minutes. */
  ZAP_SPIDER_MAX_MINUTES: z.coerce.number().int().min(1).max(60).default(5),

  // Provider, model and API key are set by an admin in Settings (app_settings, key encrypted with this).
  SETTINGS_ENCRYPTION_KEY: z.string().min(32, 'must be at least 32 characters (run npm run env:init)'),
  OLLAMA_URL: z.url().default('http://localhost:11434'),
  /** Same cap as the API: AI jobs per user per day (Philippine time). Automatic interpretations count too. */
  AI_DAILY_LIMIT: z.coerce.number().int().min(0).default(20),
  AI_MAX_INPUT_CHARS: z.coerce.number().int().min(1000).max(100_000).default(12_000),

  STORAGE_LOCAL_DIR: z.string().default('./storage'),

  // Assessment result emails. Off while SMTP_HOST is unset.
  SMTP_HOST: z.string().optional(),
  SMTP_PORT: z.coerce.number().int().min(1).max(65535).default(587),
  /** true = TLS from the first byte (port 465); false = STARTTLS when the server offers it. */
  SMTP_SECURE: bool,
  SMTP_USER: z.string().optional(),
  SMTP_PASS: z.string().optional(),
  SMTP_FROM: z.string().min(3).default('Bai-Tanaw <no-reply@tanaw.local>'),
  /** Extra recipients for every assessment email, comma-separated. The person who started the run always gets it. */
  NOTIFY_EMAIL_TO: z
    .string()
    .default('')
    .transform((v) => v.split(',').map((s) => s.trim()).filter(Boolean))
    .pipe(z.array(z.email('NOTIFY_EMAIL_TO must be comma-separated email addresses')).max(20)),
  /** Where the web app runs, for the link in the email. */
  WEB_URL: z.url().default('http://localhost:3000'),
}).superRefine((e, ctx) => {
  if (e.NODE_ENV === 'production' && e.SETTINGS_ENCRYPTION_KEY.startsWith('change-me')) {
    ctx.addIssue({ code: 'custom', path: ['SETTINGS_ENCRYPTION_KEY'], message: 'production needs a random secret (run npm run env:init)' });
  }
});

export type Env = z.infer<typeof EnvSchema> & { ALLOWED_HOSTS: string[] };

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const cleaned = Object.fromEntries(Object.entries(source).filter(([, v]) => v !== undefined && v !== ''));
  const parsed = EnvSchema.safeParse(cleaned);
  if (!parsed.success) {
    const lines = parsed.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`);
    process.stderr.write(`Invalid environment configuration:\n${lines.join('\n')}\n`);
    process.exit(1);
  }
  return { ...parsed.data, ALLOWED_HOSTS: parseAllowedHosts(parsed.data.ASSESSMENT_ALLOWED_HOSTS) };
}

export const env = loadEnv();
