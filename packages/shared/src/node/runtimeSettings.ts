// Settings an admin can change at runtime (Settings → Scanning, AI, Email), on top of .env. Both apps resolve them the
// same way: a saved value wins, .env is the default, and anything stored that no longer validates is ignored.

import { EmailSettingsBody, RuntimeSettingsBody } from '../schemas/api.js';
import { decryptSecret, encryptSecret, SecretDecryptError } from './secretBox.js';

export const RUNTIME_SETTINGS_KEY = 'runtime';
export const EMAIL_SETTINGS_KEY = 'email';
/** AAD purpose for the encrypted SMTP password, so the blob can't be reused for another setting. */
export const EMAIL_PASS_PURPOSE = 'settings.email.smtp_pass';

export interface RuntimeSettings {
  nmap_default_ports: string;
  tool_timeout_minutes: number;
  zap_spider_max_minutes: number;
  worker_concurrency: number;
  max_import_size_mb: number;
  ai_daily_limit: number;
  ai_max_input_chars: number;
  ollama_url: string;
}

export interface ResolvedRuntimeSettings {
  /** What the apps use now. */
  effective: RuntimeSettings;
  /** Only the fields an admin saved; the rest come from .env. */
  saved: Partial<RuntimeSettings>;
  /** The .env values, shown as placeholders. */
  defaults: RuntimeSettings;
}

export function resolveRuntimeSettings(row: { value: unknown } | null, defaults: RuntimeSettings): ResolvedRuntimeSettings {
  const parsed = RuntimeSettingsBody.safeParse(row?.value ?? {});
  const saved: Partial<RuntimeSettings> = {};
  if (parsed.success) {
    for (const [k, v] of Object.entries(parsed.data)) {
      if (v !== null && v !== undefined) (saved as Record<string, unknown>)[k] = v;
    }
  }
  return { effective: { ...defaults, ...saved }, saved, defaults };
}

export interface EmailSettings {
  enabled: boolean;
  host: string | null;
  port: number;
  secure: boolean;
  user: string | null;
  /** Decrypted password, only inside the process that sends. Never log or return it. */
  pass: string | null;
  from: string;
  notify_to: string[];
}

export interface ResolvedEmailSettings {
  /** "settings" once an admin saved them, "env" until then. */
  source: 'settings' | 'env';
  settings: EmailSettings;
  /** Why emails can't be sent, in words an admin can act on. */
  problem: string | null;
}

export function resolveEmailSettings(row: { value: unknown; secret: string | null } | null, envDefaults: EmailSettings, masterKey: string): ResolvedEmailSettings {
  if (!row) {
    return { source: 'env', settings: envDefaults, problem: envDefaults.enabled && envDefaults.host ? null : 'Assessment emails are off.' };
  }
  const parsed = EmailSettingsBody.safeParse(row.value);
  if (!parsed.success) return { source: 'settings', settings: { ...envDefaults, enabled: false }, problem: 'The saved email settings are invalid. Save them again.' };
  let pass: string | null = null;
  let problem: string | null = null;
  if (row.secret) {
    try {
      pass = decryptSecret(row.secret, masterKey, EMAIL_PASS_PURPOSE);
    } catch (error) {
      if (!(error instanceof SecretDecryptError)) throw error;
      problem = 'The stored SMTP password can no longer be decrypted (SETTINGS_ENCRYPTION_KEY changed). Enter it again.';
    }
  }
  const d = parsed.data;
  const settings: EmailSettings = { enabled: d.enabled, host: d.host, port: d.port, secure: d.secure, user: d.user || null, pass, from: d.from, notify_to: d.notify_to };
  if (!problem && !settings.enabled) problem = 'Assessment emails are off.';
  return { source: 'settings', settings, problem };
}

export function encryptSmtpPass(pass: string, masterKey: string): string {
  return encryptSecret(pass, masterKey, EMAIL_PASS_PURPOSE);
}
