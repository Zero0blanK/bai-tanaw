// Entry point for every queued job: mirrors status into the `jobs` table and dispatches by type.

import type { Prisma } from '@prisma/client';
import { AiBadOutputError, AiProviderError } from '../ai/errors.js';
import type { AskJson } from '../ai/provider.js';
import { logger } from '../config/logger.js';
import { prisma } from '../config/prisma.js';
import { notifyAssessmentDone } from '../lib/assessmentEmail.js';
import { scanLog } from '../lib/scanLog.js';
import { queueAutoInterpret } from '../lib/autoInterpret.js';
import { loadProviderConfig } from '../ai/provider.js';
import { runInterpret } from './interpret.js';
import { runRemediate } from './remediate.js';
import { runScan, type ToolDeps } from './runScan.js';

export interface ProcessContext {
  /** 1-based attempt number from BullMQ. */
  attempt: number;
  maxAttempts: number;
  tools?: ToolDeps;
  askJson?: AskJson;
  autoInterpret?: typeof queueAutoInterpret;
  notify?: (jobId: string) => Promise<unknown>;
}

/** Only provider hiccups and malformed replies are worth a retry; everything else fails at once. */
function isRetryable(error: unknown): boolean {
  if (error instanceof AiProviderError || error instanceof AiBadOutputError) return true;
  const name = (error as Error)?.name;
  return name === 'TimeoutError' || name === 'AbortError' || (error as Error)?.message === 'fetch failed';
}

export async function processJob(jobId: string, ctx: ProcessContext): Promise<{ status: string }> {
  // A throw means BullMQ retries the job, so the run isn't finished yet: no email check then.
  const outcome = await handleJob(jobId, ctx);
  await (ctx.notify ?? notifyAssessmentDone)(jobId).catch((error: unknown) => {
    // The email is a courtesy; the job's own result is already stored.
    logger.error('Assessment email check failed', { job_id: jobId, error: (error as Error).message });
  });
  return outcome;
}

async function handleJob(jobId: string, ctx: ProcessContext): Promise<{ status: string }> {
  const job = await prisma.job.findUnique({ where: { id: jobId } });
  if (!job) throw new Error(`Job ${jobId} not found`);
  if (job.status === 'COMPLETED') return { status: 'COMPLETED' };
  // Aborted (or closed by recovery) before it ran: nothing to do.
  if (job.status === 'FAILED') return { status: 'FAILED' };

  await prisma.job.update({
    where: { id: job.id },
    data: { status: 'ACTIVE', attempts: ctx.attempt, started_at: job.started_at ?? new Date() },
  });

  try {
    switch (job.type) {
      case 'RUN_CHECK':
      case 'RUN_NMAP':
      case 'RUN_ZAP': {
        // Tool failures are recorded on the scan; the job itself completed its work either way.
        const outcome = await runScan(job.ref_id, ctx.tools);
        const failed = outcome.status === 'FAILED';
        // The AI reads every finished scan on its own; a skip (no key, cap reached…) is recorded, not an error.
        const ai =
          outcome.status === 'DONE' && outcome.scan
            ? await (ctx.autoInterpret ?? queueAutoInterpret)({ ...outcome.scan, results: outcome.results ?? 0 }).catch((error: unknown) => ({
                queued: false as const,
                reason: `auto interpretation failed: ${(error as Error).message}`.slice(0, 300),
              }))
            : null;
        const result =
          outcome.status === 'DONE'
            ? { results: outcome.results ?? 0, findings_created: outcome.findings_created ?? 0, finding_ids: outcome.finding_ids ?? [], duplicates: outcome.duplicates ?? 0, ai }
            : undefined;
        await prisma.job.updateMany({
          where: { id: job.id, status: { in: ['ACTIVE', 'WAITING'] } },
          data: {
            status: failed ? 'FAILED' : 'COMPLETED',
            failed_reason: outcome.error ?? null,
            finished_at: new Date(),
            ...(result ? { result: result as unknown as Prisma.InputJsonValue } : {}),
          },
        });
        return { status: failed ? 'FAILED' : 'COMPLETED' };
      }
      case 'INTERPRET':
      case 'REMEDIATE': {
        if (job.type === 'INTERPRET') {
          const cfg = await loadProviderConfig().catch(() => null);
          await scanLog(job.ref_id, 'info', `AI is reading the results${cfg ? ` (${cfg.provider}, model ${cfg.model}, attempt ${ctx.attempt} of ${ctx.maxAttempts})` : ''}`);
        }
        const result =
          job.type === 'INTERPRET'
            ? await runInterpret(job.ref_id, job.created_by, ctx.askJson)
            : await runRemediate(job.ref_id, job.created_by, ctx.askJson);
        await prisma.job.updateMany({
          where: { id: job.id, status: { in: ['ACTIVE', 'WAITING'] } },
          data: { status: 'COMPLETED', failed_reason: null, result: result as unknown as Prisma.InputJsonValue, finished_at: new Date() },
        });
        if (job.type === 'INTERPRET') {
          const r = result as { findings_created?: unknown; skipped_duplicates?: unknown; ignored_refs?: unknown };
          const num = (v: unknown) => (typeof v === 'number' ? v : Array.isArray(v) ? v.length : 0);
          await scanLog(
            job.ref_id,
            'info',
            `AI finished: ${num(r.findings_created)} new findings, ${num(r.skipped_duplicates)} already recorded, ${num(r.ignored_refs)} references it couldn't match`,
          );
        }
        return { status: 'COMPLETED' };
      }
    }
  } catch (error) {
    const message = ((error as Error).message ?? String(error)).slice(0, 1000);
    const retryable = isRetryable(error);
    const final = !retryable || ctx.attempt >= ctx.maxAttempts;
    await prisma.job.updateMany({
      where: { id: job.id, status: { in: ['ACTIVE', 'WAITING'] } },
      data: { status: final ? 'FAILED' : 'WAITING', failed_reason: message, ...(final ? { finished_at: new Date() } : {}) },
    });
    logger.error('Job errored', { job_id: job.id, type: job.type, attempt: ctx.attempt, final, error: message });
    if (job.type === 'INTERPRET') {
      await scanLog(job.ref_id, final ? 'error' : 'warn', final ? `AI failed: ${message}` : `AI attempt ${ctx.attempt} failed, retrying: ${message}`);
    }
    // Throwing makes BullMQ retry; a non-retryable error is recorded and the job ends here.
    if (retryable && !final) throw error;
    return { status: 'FAILED' };
  }
}
