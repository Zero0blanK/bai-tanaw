// Runtime settings: saved in Settings, else .env. Read per request (one small query), so a change applies at once.
// Defaults are read from env at call time, so tests that change env still see their value.

import {
  EMAIL_SETTINGS_KEY,
  resolveEmailSettings,
  resolveRuntimeSettings,
  RUNTIME_SETTINGS_KEY,
  type EmailSettings,
  type ResolvedEmailSettings,
  type ResolvedRuntimeSettings,
  type RuntimeSettings,
} from '@tanaw/shared/node';
import { settingRepository } from '../repositories/setting.repository.js';
import { env } from './env.js';

export function runtimeDefaults(): RuntimeSettings {
  return {
    nmap_default_ports: env.NMAP_DEFAULT_PORTS,
    tool_timeout_minutes: Math.round(env.TOOL_TIMEOUT_MS / 60_000),
    zap_spider_max_minutes: env.ZAP_SPIDER_MAX_MINUTES,
    worker_concurrency: env.WORKER_CONCURRENCY,
    max_import_size_mb: env.MAX_IMPORT_SIZE_MB,
    ai_daily_limit: env.AI_DAILY_LIMIT,
    ai_max_input_chars: env.AI_MAX_INPUT_CHARS,
    ollama_url: env.OLLAMA_URL,
  };
}

export function emailDefaults(): EmailSettings {
  return {
    enabled: Boolean(env.SMTP_HOST),
    host: env.SMTP_HOST ?? null,
    port: env.SMTP_PORT,
    secure: env.SMTP_SECURE,
    user: env.SMTP_USER ?? null,
    pass: env.SMTP_PASS ?? null,
    from: env.SMTP_FROM,
    notify_to: env.NOTIFY_EMAIL_TO,
  };
}

export async function loadRuntime(): Promise<ResolvedRuntimeSettings> {
  return resolveRuntimeSettings(await settingRepository.find(RUNTIME_SETTINGS_KEY), runtimeDefaults());
}

/** What the API uses now. */
export async function runtime(): Promise<RuntimeSettings> {
  return (await loadRuntime()).effective;
}

export async function loadEmail(): Promise<ResolvedEmailSettings> {
  return resolveEmailSettings(await settingRepository.find(EMAIL_SETTINGS_KEY), emailDefaults(), env.SETTINGS_ENCRYPTION_KEY);
}
