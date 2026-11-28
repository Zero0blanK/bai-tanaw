// Runtime settings: saved in Settings, else .env. Read per job, so a change applies to the next job.
// Defaults are read from env at call time, so tests that change env still see their value.

import {
  EMAIL_SETTINGS_KEY,
  resolveEmailSettings,
  resolveRuntimeSettings,
  RUNTIME_SETTINGS_KEY,
  type ResolvedEmailSettings,
  type RuntimeSettings,
} from '@tanaw/shared/node';
import { env } from './env.js';
import { prisma } from './prisma.js';

/** The worker never handles uploads; this only fills the shared shape. */
const UNUSED_IMPORT_MB = 5;

export function runtimeDefaults(): RuntimeSettings {
  return {
    nmap_default_ports: env.NMAP_DEFAULT_PORTS,
    tool_timeout_minutes: Math.max(1, Math.round(env.TOOL_TIMEOUT_MS / 60_000)),
    zap_spider_max_minutes: env.ZAP_SPIDER_MAX_MINUTES,
    worker_concurrency: env.WORKER_CONCURRENCY,
    max_import_size_mb: UNUSED_IMPORT_MB,
    ai_daily_limit: env.AI_DAILY_LIMIT,
    ai_max_input_chars: env.AI_MAX_INPUT_CHARS,
    ollama_url: env.OLLAMA_URL,
  };
}

export async function runtime(): Promise<RuntimeSettings> {
  const row = await prisma.appSetting.findUnique({ where: { key: RUNTIME_SETTINGS_KEY } });
  return resolveRuntimeSettings(row, runtimeDefaults()).effective;
}

export async function loadEmail(): Promise<ResolvedEmailSettings> {
  const row = await prisma.appSetting.findUnique({ where: { key: EMAIL_SETTINGS_KEY } });
  return resolveEmailSettings(
    row,
    {
      enabled: Boolean(env.SMTP_HOST),
      host: env.SMTP_HOST ?? null,
      port: env.SMTP_PORT,
      secure: env.SMTP_SECURE,
      user: env.SMTP_USER ?? null,
      pass: env.SMTP_PASS ?? null,
      from: env.SMTP_FROM,
      notify_to: env.NOTIFY_EMAIL_TO,
    },
    env.SETTINGS_ENCRYPTION_KEY,
  );
}
