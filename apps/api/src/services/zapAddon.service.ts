// ZAP add-ons from the ZAP marketplace, managed by an admin in Settings. The API talks to the same ZAP daemon as
// the worker (ZAP_API_URL). ZAP downloads add-ons itself from its own marketplace; Bai-Tanaw only names the id.
// Installed add-ons live in ZAP's home folder (a Docker volume), so they survive container restarts.

import { ZAP_RULE_ADDONS } from '@tanaw/shared';
import { env } from '../config/env.js';
import { logger } from '../config/logger.js';
import { BadRequestError, ServiceUnavailableError } from '../utils/errors.js';
import { auditService, type Actor } from './audit.service.js';

export interface ZapAddon {
  id: string;
  name: string;
  description: string;
  version: string;
  /** ZAP's maturity label: release, beta or alpha. */
  status: string;
  installed: boolean;
  /** Bundled with ZAP and can't be removed. */
  mandatory: boolean;
  info_url: string | null;
}

interface RawAddon {
  id?: unknown;
  name?: unknown;
  description?: unknown;
  version?: unknown;
  status?: unknown;
  installationStatus?: unknown;
  mandatory?: unknown;
  infoUrl?: unknown;
}

export const ZAP_ADDON_ID = /^[A-Za-z0-9_-]{1,64}$/;
// Listing the marketplace makes ZAP fetch its catalogue; installing downloads the add-on.
const ZAP_TIMEOUT_MS = 120_000;

const text = (v: unknown) => (typeof v === 'string' ? v : '');

async function zapCall<T>(type: 'view' | 'action', name: string, params: Record<string, string> = {}, fetchImpl: typeof fetch = fetch): Promise<T> {
  const url = new URL(`/JSON/autoupdate/${type}/${name}/`, env.ZAP_API_URL);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  const headers: Record<string, string> = env.ZAP_API_KEY ? { 'X-ZAP-API-Key': env.ZAP_API_KEY } : {};
  let res: Response;
  try {
    res = await fetchImpl(url, { headers, signal: AbortSignal.timeout(ZAP_TIMEOUT_MS) });
  } catch (error) {
    logger.warn('ZAP unreachable', { url: env.ZAP_API_URL, error: (error as Error).message });
    throw new ServiceUnavailableError('ZAP is not reachable. Start it with `docker compose up -d zap` and check ZAP_API_URL.');
  }
  const body = await res.text();
  if (!res.ok) {
    // ZAP answers 400 with { code, message } for a bad id or an add-on that can't be changed.
    let message = `ZAP answered HTTP ${res.status}`;
    try {
      const parsed = JSON.parse(body) as { message?: unknown };
      if (typeof parsed.message === 'string') message = `ZAP: ${parsed.message.slice(0, 200)}`;
    } catch {
      // Not JSON: keep the status-only message.
    }
    if (res.status >= 500) throw new ServiceUnavailableError(message);
    throw new BadRequestError(message);
  }
  try {
    return JSON.parse(body) as T;
  } catch {
    throw new ServiceUnavailableError('ZAP returned a reply that is not JSON');
  }
}

function toAddon(raw: RawAddon, installed: boolean): ZapAddon | null {
  const id = text(raw.id);
  if (!ZAP_ADDON_ID.test(id)) return null;
  const info = text(raw.infoUrl);
  return {
    id,
    name: text(raw.name) || id,
    description: text(raw.description),
    version: text(raw.version),
    status: text(raw.status),
    installed,
    mandatory: raw.mandatory === 'true' || raw.mandatory === true,
    info_url: info.startsWith('https://') ? info : null,
  };
}

function assertId(id: string): void {
  if (!ZAP_ADDON_ID.test(id)) throw new BadRequestError('Add-on id may only contain letters, digits, - and _');
}

/** Number of mapped scan rules per add-on id. */
const RULES_PER_ADDON = Object.values(ZAP_RULE_ADDONS).reduce<Map<string, number>>((m, id) => m.set(id, (m.get(id) ?? 0) + 1), new Map());

export const zapAddonService = {
  /** Installed add-ons that bring scan rules: what an assessment may include or exclude. No marketplace call. */
  async listForScans(fetchImpl: typeof fetch = fetch): Promise<Array<ZapAddon & { rules: number }>> {
    const res = await zapCall<{ installedAddons?: RawAddon[] }>('view', 'installedAddons', {}, fetchImpl);
    return (res.installedAddons ?? [])
      .map((raw) => toAddon(raw, true))
      .filter((a): a is ZapAddon => a !== null && RULES_PER_ADDON.has(a.id))
      .map((a) => ({ ...a, rules: RULES_PER_ADDON.get(a.id) ?? 0 }))
      .sort((a, b) => a.name.localeCompare(b.name));
  },

  /** Every marketplace add-on plus the installed ones, installed first, then by name. */
  async list(fetchImpl: typeof fetch = fetch): Promise<ZapAddon[]> {
    const [installedRes, marketRes] = await Promise.all([
      zapCall<{ installedAddons?: RawAddon[] }>('view', 'installedAddons', {}, fetchImpl),
      zapCall<{ marketplaceAddons?: RawAddon[] }>('view', 'marketplaceAddons', {}, fetchImpl),
    ]);
    const byId = new Map<string, ZapAddon>();
    for (const raw of marketRes.marketplaceAddons ?? []) {
      const addon = toAddon(raw, raw.installationStatus === 'INSTALLED');
      if (addon) byId.set(addon.id, addon);
    }
    for (const raw of installedRes.installedAddons ?? []) {
      const addon = toAddon(raw, true);
      if (!addon) continue;
      const market = byId.get(addon.id);
      byId.set(addon.id, market ? { ...market, installed: true, mandatory: addon.mandatory } : addon);
    }
    return [...byId.values()].sort((a, b) => Number(b.installed) - Number(a.installed) || a.name.localeCompare(b.name));
  },

  async install(id: string, actor: Actor, fetchImpl: typeof fetch = fetch): Promise<{ id: string; installed: true }> {
    assertId(id);
    await zapCall('action', 'installAddon', { id }, fetchImpl);
    await auditService.log('settings_updated', actor, { metadata: { setting: 'zap_addons', change: 'installed', addon_id: id } });
    return { id, installed: true };
  },

  /**
   * Installs each id in turn (ZAP changes its own state on every install, so not in parallel). One failure doesn't
   * stop the rest; a ZAP that is down does, since every later call would fail the same way.
   */
  async installMany(ids: string[], actor: Actor, fetchImpl: typeof fetch = fetch): Promise<{ installed: string[]; failed: Array<{ id: string; error: string }> }> {
    ids.forEach(assertId);
    const installed: string[] = [];
    const failed: Array<{ id: string; error: string }> = [];
    for (const id of ids) {
      try {
        await zapCall('action', 'installAddon', { id }, fetchImpl);
        installed.push(id);
      } catch (error) {
        if (error instanceof ServiceUnavailableError && installed.length === 0 && failed.length === 0) throw error;
        if (!(error instanceof BadRequestError) && !(error instanceof ServiceUnavailableError)) throw error;
        failed.push({ id, error: error.message });
      }
    }
    if (installed.length > 0) {
      await auditService.log('settings_updated', actor, { metadata: { setting: 'zap_addons', change: 'installed', addon_ids: installed } });
    }
    return { installed, failed };
  },

  async uninstall(id: string, actor: Actor, fetchImpl: typeof fetch = fetch): Promise<{ id: string; installed: false }> {
    assertId(id);
    await zapCall('action', 'uninstallAddon', { id }, fetchImpl);
    await auditService.log('settings_updated', actor, { metadata: { setting: 'zap_addons', change: 'uninstalled', addon_id: id } });
    return { id, installed: false };
  },
};
