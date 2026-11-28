// Admin settings. Today only "ai": provider, model and the provider API key.
// The key is encrypted before it reaches the database (AES-256-GCM, scrypt-derived key, see secretBox) and is
// write-only: no endpoint ever returns it, only whether one is stored and its last 4 characters.

import type { Prisma } from '@prisma/client';
import {
  AI_DEFAULT_MODELS,
  aiProviderNeedsAccount,
  aiProviderNeedsKey,
  RuntimeSettingsBody,
  type AiSettingsInput,
  type EmailSettingsInput,
  type RuntimeSettingsInput,
} from '@tanaw/shared';
import nodemailer from 'nodemailer';
import {
  AI_SETTINGS_KEY,
  EMAIL_SETTINGS_KEY,
  encryptAiKey,
  encryptSmtpPass,
  resolveAiSettings,
  resolveRuntimeSettings,
  RUNTIME_SETTINGS_KEY,
  secretHint,
  type ResolvedAiSettings,
  type ResolvedRuntimeSettings,
} from '@tanaw/shared/node';
import { loadEmail, runtimeDefaults } from '../config/runtime.js';
import { env } from '../config/env.js';
import { logger } from '../config/logger.js';
import { BadRequestError } from '../utils/errors.js';
import { settingRepository } from '../repositories/setting.repository.js';
import { auditService, type Actor } from './audit.service.js';

export interface AiSettingsView {
  provider: ResolvedAiSettings['provider'];
  model: string;
  /** Cloudflare only. */
  account_id: string | null;
  needs_key: boolean;
  key_stored: boolean;
  key_hint: string | null;
  configured: boolean;
  problem: string | null;
  updated_at: Date | null;
  updated_by: { id: string; name: string } | null;
}

export interface AiTestResult {
  ok: boolean;
  detail: string;
}

const TEST_TIMEOUT_MS = 10_000;

async function loadResolved() {
  const row = await settingRepository.find(AI_SETTINGS_KEY);
  return { row, resolved: resolveAiSettings(row, env.SETTINGS_ENCRYPTION_KEY) };
}

/** Asks the provider whether it accepts the key, without spending tokens. */
async function probeKey(resolved: ResolvedAiSettings, fetchImpl: typeof fetch): Promise<AiTestResult> {
  if (resolved.provider === 'ollama') {
    return { ok: true, detail: 'Ollama needs no key. The worker reaches it at OLLAMA_URL when a job runs.' };
  }
  const { url, label } =
    resolved.provider === 'openrouter'
      ? { url: 'https://openrouter.ai/api/v1/key', label: 'OpenRouter' }
      : resolved.provider === 'cloudflare'
        ? // Needs the token's Workers AI permission on this account, so it checks both at once.
          { url: `https://api.cloudflare.com/client/v4/accounts/${resolved.accountId ?? ''}/ai/models/search?per_page=1`, label: 'Cloudflare' }
        : { url: 'https://api.openai.com/v1/models', label: 'OpenAI' };
  try {
    const res = await fetchImpl(url, {
      headers: { authorization: `Bearer ${resolved.apiKey ?? ''}` },
      signal: AbortSignal.timeout(TEST_TIMEOUT_MS),
    });
    if (res.ok) return { ok: true, detail: `${label} accepted the key.` };
    if (res.status === 401 || res.status === 403) return { ok: false, detail: `${label} rejected the key (HTTP ${res.status}).` };
    return { ok: false, detail: `${label} answered HTTP ${res.status}. Try again later.` };
  } catch (error) {
    logger.warn('AI key test failed to connect', { provider: resolved.provider, error: (error as Error).name });
    return { ok: false, detail: `Could not reach ${label} (${(error as Error).name}). Check the internet connection.` };
  }
}

const SMTP_TIMEOUT_MS = 15_000;

export interface EmailSettingsView {
  source: 'settings' | 'env';
  enabled: boolean;
  host: string | null;
  port: number;
  secure: boolean;
  user: string | null;
  pass_stored: boolean;
  pass_hint: string | null;
  from: string;
  notify_to: string[];
  problem: string | null;
  updated_at: Date | null;
  updated_by: { id: string; name: string } | null;
}

export const settingService = {
  async getRuntime(): Promise<ResolvedRuntimeSettings & { updated_at: Date | null; updated_by: { id: string; name: string } | null }> {
    const row = await settingRepository.find(RUNTIME_SETTINGS_KEY);
    return { ...resolveRuntimeSettings(row, runtimeDefaults()), updated_at: row?.updated_at ?? null, updated_by: row?.updater ?? null };
  },

  /** Merges the change into what is saved: a value sets the field, null resets it to .env, a missing field stays. */
  async updateRuntime(input: RuntimeSettingsInput, actor: Actor) {
    const current = await settingRepository.find(RUNTIME_SETTINGS_KEY);
    const stored = RuntimeSettingsBody.safeParse(current?.value ?? {});
    const merged: Record<string, unknown> = { ...(stored.success ? stored.data : {}) };
    for (const [k, v] of Object.entries(input)) {
      if (v === undefined) continue;
      if (v === null) delete merged[k];
      else merged[k] = v;
    }
    await settingRepository.upsert(RUNTIME_SETTINGS_KEY, { value: merged as Prisma.InputJsonObject, secret: null, secret_hint: null, updated_by: actor.id ?? null });
    await auditService.log('settings_updated', actor, { metadata: { setting: 'runtime', changed: Object.keys(input), values: input as Prisma.InputJsonObject } });
    return this.getRuntime();
  },

  async getEmail(): Promise<EmailSettingsView> {
    const [row, resolved] = await Promise.all([settingRepository.find(EMAIL_SETTINGS_KEY), loadEmail()]);
    const s = resolved.settings;
    return {
      source: resolved.source,
      enabled: s.enabled,
      host: s.host,
      port: s.port,
      secure: s.secure,
      user: s.user,
      // From .env the password can be set but is never shown; from Settings only its last 4 characters are.
      pass_stored: resolved.source === 'settings' ? Boolean(row?.secret) : Boolean(s.pass),
      pass_hint: resolved.source === 'settings' ? (row?.secret_hint ?? null) : null,
      from: s.from,
      notify_to: s.notify_to,
      problem: resolved.problem,
      updated_at: row?.updated_at ?? null,
      updated_by: row?.updater ?? null,
    };
  },

  async updateEmail(input: EmailSettingsInput, actor: Actor): Promise<EmailSettingsView> {
    const current = await settingRepository.find(EMAIL_SETTINGS_KEY);
    let secret = current?.secret ?? null;
    let secret_hint = current?.secret_hint ?? null;
    let passChange: 'set' | 'cleared' | 'unchanged' = 'unchanged';
    if (input.pass) {
      secret = encryptSmtpPass(input.pass, env.SETTINGS_ENCRYPTION_KEY);
      secret_hint = secretHint(input.pass);
      passChange = 'set';
    } else if (input.clear_pass) {
      secret = null;
      secret_hint = null;
      passChange = 'cleared';
    }
    const { pass: _pass, clear_pass: _clear, ...value } = input;
    await settingRepository.upsert(EMAIL_SETTINGS_KEY, { value: value as Prisma.InputJsonObject, secret, secret_hint, updated_by: actor.id ?? null });
    // Never the password itself, not even its hint.
    await auditService.log('settings_updated', actor, {
      metadata: { setting: 'email', enabled: value.enabled, host: value.host, port: value.port, recipients: value.notify_to.length, pass: passChange },
    });
    return this.getEmail();
  },

  /** Drops the saved email settings, so .env applies again. */
  async resetEmail(actor: Actor): Promise<EmailSettingsView> {
    await settingRepository.remove(EMAIL_SETTINGS_KEY);
    await auditService.log('settings_updated', actor, { metadata: { setting: 'email', reset: true } });
    return this.getEmail();
  },

  /** Sends one test message with the settings in use now. Answers with what the server said, never throws on SMTP errors. */
  async testEmail(to: string, actor: Actor): Promise<{ ok: boolean; detail: string }> {
    const { settings: s } = await loadEmail();
    if (!s.host) return { ok: false, detail: 'No SMTP host is set.' };
    const transport = nodemailer.createTransport({
      host: s.host,
      port: s.port,
      secure: s.secure,
      ...(s.user ? { auth: { user: s.user, pass: s.pass ?? '' } } : {}),
      connectionTimeout: SMTP_TIMEOUT_MS,
      greetingTimeout: SMTP_TIMEOUT_MS,
      socketTimeout: SMTP_TIMEOUT_MS,
    });
    try {
      await transport.sendMail({
        from: s.from,
        to,
        subject: 'Bai-Tanaw test email',
        text: 'This is a test email from Bai-Tanaw Settings. Assessment results will be sent the same way.',
      });
      await auditService.log('settings_updated', actor, { metadata: { setting: 'email', test_sent: true } });
      return { ok: true, detail: `Sent to ${to} through ${s.host}:${s.port}.` };
    } catch (error) {
      logger.warn('Test email failed', { host: s.host, port: s.port, error: (error as Error).message });
      return { ok: false, detail: `The mail server refused or could not be reached: ${(error as Error).message.slice(0, 200)}` };
    } finally {
      transport.close();
    }
  },

  /** What the API and worker will use for AI calls. The decrypted key stays inside the process. */
  async resolveAi(): Promise<ResolvedAiSettings> {
    return (await loadResolved()).resolved;
  },

  async getAi(): Promise<AiSettingsView> {
    const { row, resolved } = await loadResolved();
    return {
      provider: resolved.provider,
      model: resolved.model,
      account_id: resolved.accountId,
      needs_key: aiProviderNeedsKey(resolved.provider),
      key_stored: Boolean(row?.secret),
      key_hint: row?.secret ? row.secret_hint : null,
      configured: resolved.configured,
      problem: resolved.problem,
      updated_at: row?.updated_at ?? null,
      updated_by: row?.updater ?? null,
    };
  },

  async updateAi(input: AiSettingsInput, actor: Actor): Promise<AiSettingsView> {
    const current = await settingRepository.find(AI_SETTINGS_KEY);
    let secret = current?.secret ?? null;
    let secret_hint = current?.secret_hint ?? null;
    let keyChange: 'set' | 'cleared' | 'unchanged' = 'unchanged';
    if (input.api_key) {
      secret = encryptAiKey(input.api_key, env.SETTINGS_ENCRYPTION_KEY);
      secret_hint = secretHint(input.api_key);
      keyChange = 'set';
    } else if (input.clear_key) {
      secret = null;
      secret_hint = null;
      keyChange = 'cleared';
    }
    const model = input.model || AI_DEFAULT_MODELS[input.provider];
    let accountId: string | null = null;
    if (aiProviderNeedsAccount(input.provider)) {
      // Keep the stored id when the form leaves it out (e.g. only the model changed).
      const stored = (current?.value as { account_id?: unknown } | null)?.account_id;
      accountId = input.account_id ?? (typeof stored === 'string' ? stored : null);
      if (!accountId) throw new BadRequestError('Cloudflare needs the account id', [{ path: 'account_id', message: 'Required for Cloudflare' }]);
    }
    await settingRepository.upsert(AI_SETTINGS_KEY, {
      value: { provider: input.provider, model, ...(accountId ? { account_id: accountId } : {}) },
      secret,
      secret_hint,
      updated_by: actor.id ?? null,
    });
    // Never the key itself, not even its hint.
    await auditService.log('settings_updated', actor, { metadata: { setting: 'ai', provider: input.provider, model, key: keyChange } });
    return this.getAi();
  },

  async testAi(fetchImpl: typeof fetch = fetch): Promise<AiTestResult> {
    const resolved = await this.resolveAi();
    if (!resolved.configured) return { ok: false, detail: resolved.problem ?? 'AI is not configured.' };
    return probeKey(resolved, fetchImpl);
  },
};
