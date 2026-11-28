// Runs one tool scan (RUN_CHECK, RUN_NMAP, RUN_ZAP): re-check scope, run the tool, store raw output,
// then insert results, turn them into PENDING tool findings and mark the scan DONE, all in one transaction.

import type { Prisma } from '@prisma/client';
import { openApiCandidates, scopeRequestsForScan, type ScanParams, type ScanResultInput } from '@tanaw/shared';
import { storageKeys } from '@tanaw/shared/node';
import { env } from '../config/env.js';
import { runtime } from '../config/runtime.js';
import { logger } from '../config/logger.js';
import { prisma } from '../config/prisma.js';
import { storage } from '../config/storage.js';
import { createScopeGuard, ScopeBlockedError, type ScopeGuard } from '../lib/scope.js';
import { summarizeResult } from '../lib/resultSummary.js';
import { ScanAbortedError, watchAbort } from '../lib/abort.js';
import { scanLog } from '../lib/scanLog.js';
import { createToolFindings } from '../lib/toolFindings.js';
import { runDnsLookup } from '../tools/dns.js';
import type { ToolOutput } from '../tools/http.js';
import { runHttpCheck } from '../tools/httpCheck.js';
import { runNmap } from '../tools/nmap.js';
import { discoverOpenApi, runOpenApiImport } from '../tools/openapi.js';
import { runZap } from '../tools/zap.js';

export interface ToolDeps {
  httpCheck: typeof runHttpCheck;
  dns: typeof runDnsLookup;
  openapi: typeof runOpenApiImport;
  openapiDiscover: typeof discoverOpenApi;
  nmap: typeof runNmap;
  zap: typeof runZap;
}

const defaultDeps: ToolDeps = {
  httpCheck: runHttpCheck,
  dns: runDnsLookup,
  openapi: runOpenApiImport,
  openapiDiscover: discoverOpenApi,
  nmap: runNmap,
  zap: runZap,
};

async function runTool(
  tool: string,
  params: ScanParams,
  scanId: string,
  guard: ScopeGuard,
  deps: ToolDeps,
  target: { base_url: string; scope_rules: Array<{ asset_type: string; value: string; in_scope: boolean }> },
  signal: AbortSignal,
): Promise<ToolOutput<ScanResultInput>> {
  const onProgress = (msg: string) => void scanLog(scanId, 'info', msg);
  const limits = await runtime();
  const timeoutMs = limits.tool_timeout_minutes * 60_000;
  switch (tool) {
    case 'HTTP_CHECK':
      return deps.httpCheck(params.url as string, { allows: (r) => guard.allows(r), onProgress });
    case 'DNS':
      return deps.dns(params.host as string, undefined, onProgress);
    case 'OPENAPI':
      if (params.discover) {
        // The default URL first, then the usual spec paths on every in-scope host.
        const candidates = [...new Set([params.url as string, ...openApiCandidates(target.base_url, target.scope_rules)])];
        onProgress(`Looking for an OpenAPI spec at ${candidates.length} URLs`);
        return deps.openapiDiscover(candidates, { allows: (r) => guard.allows(r), onProgress });
      }
      onProgress(`Fetching the OpenAPI spec at ${params.url as string}`);
      return deps.openapi(params.url as string);
    case 'NMAP': {
      const out = await deps.nmap(params.host as string, params.ports as string, {
        bin: env.NMAP_BIN,
        dockerImage: env.NMAP_DOCKER_IMAGE,
        timeoutMs,
        timing: params.nmap?.timing,
        versionDetection: params.nmap?.version_detection,
        onProgress,
        signal,
        flags: params.nmap?.flags,
      });
      // Defence in depth: every host Nmap reports must be in scope too.
      await guard.assertAll(out.hosts.map((h) => ({ host: h.host, port: h.port })));
      return out;
    }
    case 'ZAP':
      return deps.zap(params.url as string, `tanaw-${scanId}`, {
        apiUrl: env.ZAP_API_URL,
        apiKey: env.ZAP_API_KEY,
        // The server's limits win over what was stored with the scan.
        spiderMaxMinutes: Math.min(params.zap?.spider_minutes ?? limits.zap_spider_max_minutes, limits.zap_spider_max_minutes),
        maxDepth: params.zap?.max_depth,
        excludeAddons: params.zap?.exclude_addons,
        onProgress,
        signal,
        activeScan: env.ZAP_ACTIVE_SCAN_ENABLED && (params.zap?.active_scan ?? true),
        timeoutMs,
        allows: (r) => guard.allows(r),
      });
    default:
      throw new Error(`Unsupported tool ${tool}`);
  }
}

export interface ScanOutcome {
  status: 'DONE' | 'FAILED' | 'SKIPPED';
  results?: number;
  findings_created?: number;
  finding_ids?: string[];
  /** Tool findings not created because the same problem is already recorded for the target. */
  duplicates?: number;
  error?: string;
  /** What the automatic AI interpretation needs to know about the scan. */
  scan?: { id: string; tool: string; target_id: string; actor_id: string | null };
}

const MAX_RESULT_LINES = 80;
const MAX_FINDING_LINES = 40;

/** One line per result, then one per new finding with its suggested severity. Capped, with a count of the rest. */
async function logResultsAndFindings(scanId: string, results: ScanResultInput[], findingIds: string[]): Promise<void> {
  for (const r of results.slice(0, MAX_RESULT_LINES)) await scanLog(scanId, 'info', summarizeResult(r));
  if (results.length > MAX_RESULT_LINES) await scanLog(scanId, 'info', `… and ${results.length - MAX_RESULT_LINES} more results`);
  if (findingIds.length === 0) return;
  const rows = await prisma.finding.findMany({
    where: { id: { in: findingIds.slice(0, MAX_FINDING_LINES) } },
    select: { title: true, ai_severity: true, affected_asset: true },
  });
  for (const f of rows) await scanLog(scanId, 'info', `New finding [${f.ai_severity ?? 'unrated'}] ${f.title} on ${f.affected_asset.slice(0, 120)}`);
  if (findingIds.length > MAX_FINDING_LINES) await scanLog(scanId, 'info', `… and ${findingIds.length - MAX_FINDING_LINES} more new findings`);
}

export async function runScan(scanId: string, deps: ToolDeps = defaultDeps): Promise<ScanOutcome> {
  const scan = await prisma.scan.findUnique({
    where: { id: scanId },
    include: {
      target: {
        select: {
          id: true,
          base_url: true,
          test_window_start: true,
          test_window_end: true,
          scope_rules: { select: { asset_type: true, value: true, in_scope: true } },
        },
      },
    },
  });
  if (!scan) throw new Error(`Scan ${scanId} not found`);
  if (scan.status === 'DONE' || scan.status === 'FAILED') return { status: 'SKIPPED' };

  // Only a queued scan starts: one aborted while it waited stays as the API left it.
  const started = await prisma.scan.updateMany({ where: { id: scan.id, status: { in: ['QUEUED', 'RUNNING'] } }, data: { status: 'RUNNING', started_at: new Date() } });
  if (started.count === 0) return { status: 'SKIPPED' };
  await scanLog(scan.id, 'info', `Started ${scan.tool} on ${scan.target.base_url}`);
  const abort = watchAbort(scan.id);
  const params = (scan.params ?? {}) as ScanParams;
  const guard = createScopeGuard(scan.target, scan.started_by, scan.id);

  try {
    const requests = scopeRequestsForScan(scan.tool, params);
    if (!requests) throw new Error(`Scan ${scan.id} has invalid params for ${scan.tool}`);
    await guard.assertWithinTestWindow();
    await guard.assertAll(requests);
    await scanLog(scan.id, 'info', 'Scope and test window checked');

    const output = await runTool(scan.tool, params, scan.id, guard, deps, scan.target, abort.signal);
    if (abort.signal.aborted) throw new ScanAbortedError();
    const rawKey = output.raw ? await storage.put(storageKeys.scanRaw(scan.target.id, scan.id, output.raw.ext), output.raw.content) : null;

    const findings = await prisma.$transaction(async (tx) => {
      const rows = await tx.scanResult.createManyAndReturn({
        data: output.results.map((r) => ({ scan_id: scan.id, type: r.type, data: r.data as Prisma.InputJsonValue })),
        select: { id: true, type: true, data: true },
      });
      const created = await createToolFindings(
        tx,
        { id: scan.id, tool: scan.tool, target_id: scan.target.id, target_base_url: scan.target.base_url, actor_id: scan.started_by },
        rows,
      );
      // Saved only if the scan is still running: an abort that landed meanwhile rolls the results back.
      const saved = await tx.scan.updateMany({
        where: { id: scan.id, status: 'RUNNING' },
        data: {
          status: 'DONE',
          finished_at: new Date(),
          raw_output_path: rawKey,
          error: null,
          ...(output.params ? { params: { ...params, ...output.params } as Prisma.InputJsonValue } : {}),
        },
      });
      if (saved.count === 0) throw new ScanAbortedError();
      return created;
    });
    logger.info('Scan finished', { scan_id: scan.id, tool: scan.tool, results: output.results.length, findings: findings.created });
    await logResultsAndFindings(scan.id, output.results, findings.finding_ids);
    const known = findings.duplicates ? `, ${findings.duplicates} already recorded` : '';
    await scanLog(scan.id, 'info', `Finished: ${output.results.length} results, ${findings.created} new findings${known}`);
    return {
      status: 'DONE',
      results: output.results.length,
      findings_created: findings.created,
      finding_ids: findings.finding_ids,
      duplicates: findings.duplicates,
      scan: { id: scan.id, tool: scan.tool, target_id: scan.target.id, actor_id: scan.started_by },
    };
  } catch (error) {
    if (error instanceof ScanAbortedError || abort.signal.aborted) {
      // The API already marked the scan aborted; keep its message.
      await scanLog(scan.id, 'warn', 'Stopped: the assessment was aborted');
      return { status: 'FAILED', error: 'Aborted' };
    }
    const message = (error instanceof ScopeBlockedError ? error.message : (error as Error).message ?? String(error)).slice(0, 1000);
    await prisma.scan.updateMany({ where: { id: scan.id, status: 'RUNNING' }, data: { status: 'FAILED', error: message, finished_at: new Date() } });
    logger.warn('Scan failed', { scan_id: scan.id, tool: scan.tool, error: message });
    await scanLog(scan.id, 'error', `Failed: ${message}`);
    return { status: 'FAILED', error: message };
  } finally {
    abort.stop();
  }
}
