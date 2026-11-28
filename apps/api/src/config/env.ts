// Validates every environment variable the API needs at startup.
// A missing or malformed value crashes the process with a clear message, never with a stack trace deep in a request.

import { parseAllowedHosts } from '@tanaw/shared';
import { z } from 'zod';

const duration = z.string().regex(/^\d+[smhd]$/, 'must look like 15m, 7d, 3600s');

const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  APP_NAME: z.string().default('Bai-Tanaw'),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  WEB_URL: z.url().default('http://localhost:3000'),
  CORS_ORIGIN: z.string().min(1).default('http://localhost:3000'),

  DATABASE_URL: z.string().min(1),
  REDIS_URL: z.string().min(1).default('redis://localhost:6379'),

  JWT_ACCESS_SECRET: z.string().min(16, 'must be at least 16 characters'),
  JWT_REFRESH_SECRET: z.string().min(16, 'must be at least 16 characters'),
  JWT_ACCESS_TTL: duration.default('15m'),
  JWT_REFRESH_TTL: duration.default('7d'),
  BCRYPT_ROUNDS: z.coerce.number().int().min(4).max(15).default(12),

  ASSESSMENT_ALLOWED_HOSTS: z.string().default(''),

  // Master key for secrets admins enter in Settings (the AI provider key). Losing or changing it means
  // re-entering those secrets; it never encrypts anything else.
  SETTINGS_ENCRYPTION_KEY: z.string().min(32, 'must be at least 32 characters (run npm run env:init)'),
  AI_DAILY_LIMIT: z.coerce.number().int().min(0).default(20),

  NMAP_DEFAULT_PORTS: z.string().default('80,443'),
  // Same ZAP daemon as the worker; the API uses it only to manage add-ons in Settings.
  ZAP_API_URL: z.url().default('http://localhost:8090'),
  ZAP_API_KEY: z.string().optional(),
  // Same values as the worker: limits on the ZAP options a user may pick per scan.
  ZAP_ACTIVE_SCAN_ENABLED: z.enum(['true', 'false']).default('false').transform((v) => v === 'true'),
  ZAP_SPIDER_MAX_MINUTES: z.coerce.number().int().min(1).max(60).default(5),

  STORAGE_LOCAL_DIR: z.string().default('./storage'),
  MAX_IMPORT_SIZE_MB: z.coerce.number().int().min(1).max(50).default(5),

  // Worker values the API only shows as defaults in Settings (the worker reads its own copy).
  TOOL_TIMEOUT_MS: z.coerce.number().int().min(60_000).max(3_600_000).default(900_000),
  WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(10).default(2),
  AI_MAX_INPUT_CHARS: z.coerce.number().int().min(1000).max(100_000).default(12_000),
  OLLAMA_URL: z.url().default('http://localhost:11434'),
  // Assessment email defaults, used until an admin saves Settings → Email, and for its test email.
  SMTP_HOST: z.string().optional(),
  SMTP_PORT: z.coerce.number().int().min(1).max(65535).default(587),
  SMTP_SECURE: z.enum(['true', 'false']).default('false').transform((v) => v === 'true'),
  SMTP_USER: z.string().optional(),
  SMTP_PASS: z.string().optional(),
  SMTP_FROM: z.string().min(3).default('Bai-Tanaw <no-reply@tanaw.local>'),
  NOTIFY_EMAIL_TO: z
    .string()
    .default('')
    .transform((v) => v.split(',').map((s) => s.trim()).filter(Boolean))
    .pipe(z.array(z.email('NOTIFY_EMAIL_TO must be comma-separated email addresses')).max(20)),
}).superRefine((e, ctx) => {
  if (e.NODE_ENV !== 'production') return;
  for (const key of ['JWT_ACCESS_SECRET', 'JWT_REFRESH_SECRET', 'SETTINGS_ENCRYPTION_KEY'] as const) {
    if (e[key].length < 32 || e[key].startsWith('change-me')) {
      ctx.addIssue({ code: 'custom', path: [key], message: 'production needs a random secret of 32+ characters' });
    }
  }
  if (e.JWT_ACCESS_SECRET === e.JWT_REFRESH_SECRET) {
    ctx.addIssue({ code: 'custom', path: ['JWT_REFRESH_SECRET'], message: 'must differ from JWT_ACCESS_SECRET' });
  }
  if (e.BCRYPT_ROUNDS < 10) {
    ctx.addIssue({ code: 'custom', path: ['BCRYPT_ROUNDS'], message: 'production needs at least 10' });
  }
});

export type Env = z.infer<typeof EnvSchema> & { ALLOWED_HOSTS: string[] };

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  // Treat empty strings as unset so `KEY=` in .env falls back to the default.
  const cleaned = Object.fromEntries(Object.entries(source).filter(([, v]) => v !== undefined && v !== ''));
  const parsed = EnvSchema.safeParse(cleaned);
  if (!parsed.success) {
    const lines = parsed.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`);
    // Startup failure: write directly, the logger may depend on env.
    process.stderr.write(`Invalid environment configuration:\n${lines.join('\n')}\n`);
    process.exit(1);
  }
  return { ...parsed.data, ALLOWED_HOSTS: parseAllowedHosts(parsed.data.ASSESSMENT_ALLOWED_HOSTS) };
}

export const env = loadEnv();
