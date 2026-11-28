// OWASP ZAP through its daemon API (WSTG-CONF, passive checks). Flow:
//   new session → context limited to the scan URL prefix → access URL → spider (context only, subtree only)
//   → wait for passive scanning → Traditional JSON report → keep only in-scope sites/instances, redacted.
// Active scanning (attacks) runs only when ZAP_ACTIVE_SCAN_ENABLED=true (instructor approval).
// The daemon is shared state, so runs are serialized with a simple in-process lock.

import type { ScanResultInput } from '@tanaw/shared';
import { parseZapJson, redact } from '@tanaw/shared/node';
import { ZAP_MAX_DEPTH, ZAP_RULE_ADDONS } from '@tanaw/shared';
import { logger } from '../config/logger.js';
import type { ToolOutput } from './http.js';

export interface ZapOptions {
  apiUrl: string;
  apiKey?: string | undefined;
  spiderMaxMinutes: number;
  /** How many links deep the spider follows (1-10). */
  maxDepth?: number | undefined;
  activeScan: boolean;
  /** Add-ons whose scan rules are off for this scan and switched back on after (rule → add-on from ZAP_RULE_ADDONS). */
  excludeAddons?: readonly string[] | undefined;
  timeoutMs: number;
  /** Scope guard for every URL ZAP reports back. */
  allows: (request: { url: string }) => Promise<boolean>;
  fetchImpl?: typeof fetch;
  pollMs?: number;
  /** Receives short progress lines for the live log. */
  onProgress?: ((msg: string) => void) | undefined;
}

type Params = Record<string, string | number | boolean>;

export class ZapClient {
  constructor(
    private readonly apiUrl: string,
    private readonly apiKey: string | undefined,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  private async call(format: 'JSON' | 'OTHER', component: string, type: string, name: string, params: Params = {}) {
    const url = new URL(`/${format}/${component}/${type}/${name}/`, this.apiUrl);
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, String(v));
    const headers: Record<string, string> = {};
    if (this.apiKey) headers['X-ZAP-API-Key'] = this.apiKey;
    const res = await this.fetchImpl(url, { headers, signal: AbortSignal.timeout(60_000) });
    const text = await res.text();
    if (!res.ok) throw new Error(`ZAP API ${component}/${name} returned HTTP ${res.status}: ${text.slice(0, 200)}`);
    return text;
  }

  async json<T = Record<string, unknown>>(component: string, type: 'view' | 'action', name: string, params: Params = {}): Promise<T> {
    return JSON.parse(await this.call('JSON', component, type, name, params)) as T;
  }

  jsonReport(): Promise<string> {
    return this.call('OTHER', 'core', 'other', 'jsonreport');
  }
}

const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

let lock: Promise<unknown> = Promise.resolve();
let running = 0;
function serialized<T>(fn: () => Promise<T>): Promise<T> {
  const tracked = async () => {
    running += 1;
    try {
      return await fn();
    } finally {
      running -= 1;
    }
  };
  const run = lock.then(tracked, tracked);
  lock = run.catch(() => undefined);
  return run;
}

/** True while this process is running a ZAP scan, so recovery never stops a scan that is still being watched. */
export const isZapBusy = () => running > 0;

/** Stops every spider and active scan in the daemon (used for a scan whose worker died). */
export async function stopAllZapScans(apiUrl: string, apiKey: string | undefined, fetchImpl: typeof fetch = fetch): Promise<void> {
  const zap = new ZapClient(apiUrl, apiKey, fetchImpl);
  await zap.json('ascan', 'action', 'stopAllScans');
  await zap.json('spider', 'action', 'stopAllScans');
}

async function waitFor(check: () => Promise<boolean>, deadline: number, pollMs: number, what: string) {
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error(`ZAP ${what} did not finish in time`);
    await sleep(pollMs);
  }
}

/** Polls the spider or active scan status until 100%, reporting every step of 10 points or more. */
async function waitForPercent(
  zap: ZapClient,
  component: 'spider' | 'ascan',
  scanId: string,
  deadline: number,
  pollMs: number,
  onProgress: ZapOptions['onProgress'],
): Promise<void> {
  const label = component === 'spider' ? 'Spider' : 'Active scan';
  let reported = 0;
  await waitFor(
    async () => {
      const pct = Number((await zap.json<{ status: string }>(component, 'view', 'status', { scanId })).status);
      if (Number.isFinite(pct) && pct >= reported + 10) {
        reported = pct - (pct % 10);
        onProgress?.(`${label} ${pct}%`);
      }
      return pct === 100;
    },
    deadline,
    pollMs,
    component === 'spider' ? 'spider' : 'active scan',
  );
}

/** Keeps alerts whose instances are in scope; drops out-of-scope instances and alerts left with none. */
async function filterInScope(results: ScanResultInput[], allows: ZapOptions['allows']): Promise<ScanResultInput[]> {
  const kept: ScanResultInput[] = [];
  for (const result of results) {
    if (result.type !== 'ALERT') continue;
    const instances = [];
    for (const instance of result.data.instances) {
      if (instance.uri && (await allows({ url: instance.uri }))) instances.push(instance);
    }
    if (instances.length > 0) kept.push({ type: 'ALERT', data: { ...result.data, instances } });
  }
  return kept;
}

interface ZapScanner {
  id?: unknown;
  enabled?: unknown;
}

/** Enabled rules that belong to an excluded add-on. Rules the map doesn't know stay on. */
async function rulesToSwitchOff(zap: ZapClient, component: 'pscan' | 'ascan', excluded: ReadonlySet<string>): Promise<string[]> {
  const { scanners = [] } = await zap.json<{ scanners?: ZapScanner[] }>(component, 'view', 'scanners');
  return scanners
    .filter((s) => s.enabled === 'true' && typeof s.id === 'string' && /^\d+$/.test(s.id))
    .map((s) => s.id as string)
    .filter((id) => {
      const addon = ZAP_RULE_ADDONS[id];
      return addon !== undefined && excluded.has(addon);
    });
}

export function runZap(url: string, contextName: string, options: ZapOptions): Promise<ToolOutput<ScanResultInput>> {
  return serialized(async () => {
    const zap = new ZapClient(options.apiUrl, options.apiKey, options.fetchImpl);
    const pollMs = options.pollMs ?? 2_000;
    const deadline = Date.now() + options.timeoutMs;

    // Switch off the excluded add-ons' rules, and always switch them back on: the daemon is shared.
    const switchedOff = { pscan: [] as string[], ascan: [] as string[] };
    try {
      if (options.excludeAddons && options.excludeAddons.length > 0) {
        const excluded = new Set(options.excludeAddons);
        switchedOff.pscan = await rulesToSwitchOff(zap, 'pscan', excluded);
        if (switchedOff.pscan.length > 0) await zap.json('pscan', 'action', 'disableScanners', { ids: switchedOff.pscan.join(',') });
        if (options.activeScan) {
          switchedOff.ascan = await rulesToSwitchOff(zap, 'ascan', excluded);
          if (switchedOff.ascan.length > 0) await zap.json('ascan', 'action', 'disableScanners', { ids: switchedOff.ascan.join(',') });
        }
        options.onProgress?.(
          `Excluded add-ons: ${[...excluded].join(', ')} (${switchedOff.pscan.length + switchedOff.ascan.length} rules switched off for this scan)`,
        );
      }
      return await scanOnce(zap, url, contextName, options, pollMs, deadline);
    } finally {
      // A failed restore must not replace the scan's own result or error, so it is logged instead of thrown.
      for (const component of ['pscan', 'ascan'] as const) {
        const ids = switchedOff[component];
        if (ids.length === 0) continue;
        await zap.json(component, 'action', 'enableScanners', { ids: ids.join(',') }).catch((error: unknown) => {
          logger.error('Could not switch ZAP rules back on', { component, rules: ids.length, error: (error as Error).message });
        });
      }
    }
  });
}

async function scanOnce(zap: ZapClient, url: string, contextName: string, options: ZapOptions, pollMs: number, deadline: number): Promise<ToolOutput<ScanResultInput>> {
  await zap.json('core', 'action', 'newSession', { overwrite: true });
  const { contextId } = await zap.json<{ contextId: string }>('context', 'action', 'newContext', { contextName });
  await zap.json('context', 'action', 'includeInContext', { contextName, regex: `^${escapeRegex(url)}.*` });
  await zap.json('spider', 'action', 'setOptionMaxDuration', { Integer: options.spiderMaxMinutes });
  await zap.json('spider', 'action', 'setOptionMaxDepth', { Integer: Math.min(Math.max(options.maxDepth ?? 5, 1), ZAP_MAX_DEPTH) });

  await zap.json('core', 'action', 'accessUrl', { url, followRedirects: false });
  const { scan: spiderId } = await zap.json<{ scan: string }>('spider', 'action', 'scan', {
    url,
    contextName,
    recurse: true,
    subtreeOnly: true,
  });
  options.onProgress?.(`Spider started (up to ${options.spiderMaxMinutes} min)`);
  await waitForPercent(zap, 'spider', spiderId, deadline, pollMs, options.onProgress);

  if (options.activeScan) {
    const { scan: ascanId } = await zap.json<{ scan: string }>('ascan', 'action', 'scan', {
      url,
      contextId,
      recurse: true,
      inScopeOnly: true,
    });
    options.onProgress?.('Active scan started');
    await waitForPercent(zap, 'ascan', ascanId, deadline, pollMs, options.onProgress);
  }

  let lastLeft = -1;
  await waitFor(
    async () => {
      const left = Number((await zap.json<{ recordsToScan: string }>('pscan', 'view', 'recordsToScan')).recordsToScan);
      if (left > 0 && left !== lastLeft) options.onProgress?.(`Passive scan: ${left} responses left`);
      lastLeft = left;
      return left === 0;
    },
    deadline,
    pollMs,
    'passive scan',
  );

  const report = await zap.jsonReport();
  await zap.json('context', 'action', 'removeContext', { contextName }).catch(() => undefined);

  const parsed = parseZapJson(report);
  options.onProgress?.(`ZAP reported ${parsed.results.length} alert types`);
  return { results: await filterInScope(parsed.results, options.allows), raw: { ext: 'json', content: redact(report) } };
}
