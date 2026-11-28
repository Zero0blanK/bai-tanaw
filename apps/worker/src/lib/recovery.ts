// Closes jobs whose worker died. BullMQ fails a job that stalled too often (its worker was killed or restarted
// mid-run), but our jobs/scans rows would stay ACTIVE/RUNNING forever. This marks them FAILED with the reason, logs it
// to the live log, stops a ZAP scan nobody is watching any more, and runs the assessment email check.

import { env } from '../config/env.js';
import { logger } from '../config/logger.js';
import { prisma } from '../config/prisma.js';
import { isZapBusy, stopAllZapScans } from '../tools/zap.js';
import { notifyAssessmentDone } from './assessmentEmail.js';
import { getQueueJobState } from './queue.js';
import { scanLog } from './scanLog.js';

const TOOL_JOBS = new Set(['RUN_CHECK', 'RUN_NMAP', 'RUN_ZAP']);
const SWEEP_LIMIT = 500;

/** Marks an open job (and its scan) FAILED. Idempotent: finished jobs are left alone. True when something changed. */
export async function failOrphanedJob(jobId: string, reason: string): Promise<boolean> {
  const job = await prisma.job.findUnique({ where: { id: jobId }, select: { id: true, type: true, ref_id: true, status: true } });
  if (!job || job.status === 'COMPLETED' || job.status === 'FAILED') return false;

  const message = reason.slice(0, 1000);
  await prisma.job.update({ where: { id: job.id }, data: { status: 'FAILED', failed_reason: message, finished_at: new Date() } });
  if (TOOL_JOBS.has(job.type)) {
    const scan = await prisma.scan.findUnique({ where: { id: job.ref_id }, select: { tool: true } });
    // Only an unfinished scan is changed; a scan that finished before the worker died keeps its result.
    await prisma.scan.updateMany({
      where: { id: job.ref_id, status: { in: ['QUEUED', 'RUNNING'] } },
      data: { status: 'FAILED', error: message, finished_at: new Date() },
    });
    if (scan?.tool === 'ZAP' && !isZapBusy()) {
      await stopAllZapScans(env.ZAP_API_URL, env.ZAP_API_KEY).catch((error: unknown) => {
        logger.warn('Could not stop the abandoned ZAP scan', { job_id: job.id, error: (error as Error).message });
      });
    }
  }
  if (job.type !== 'REMEDIATE') await scanLog(job.ref_id, 'error', message);
  logger.warn('Orphaned job closed', { job_id: job.id, type: job.type, reason: message });
  await notifyAssessmentDone(job.id).catch((error: unknown) => {
    logger.error('Assessment email check failed', { job_id: job.id, error: (error as Error).message });
  });
  return true;
}

/** At start-up: closes open jobs that BullMQ already failed or no longer has (failed while no worker ran). */
export async function recoverOrphanedJobs(): Promise<number> {
  const open = await prisma.job.findMany({
    where: { status: { in: ['WAITING', 'ACTIVE'] } },
    select: { id: true, bull_job_id: true },
    orderBy: { created_at: 'asc' },
    take: SWEEP_LIMIT,
  });
  let closed = 0;
  for (const job of open) {
    const state = await getQueueJobState(job.bull_job_id ?? job.id);
    if (state === 'failed') closed += Number(await failOrphanedJob(job.id, 'The worker stopped during this job (restarted or crashed). Run it again.'));
    else if (state === 'unknown') closed += Number(await failOrphanedJob(job.id, 'The queue lost this job. Run it again.'));
  }
  if (closed > 0) logger.info('Closed orphaned jobs', { count: closed });
  return closed;
}
