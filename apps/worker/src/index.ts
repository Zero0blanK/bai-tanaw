// Worker entry point: consumes the assessment queue. Each job carries only { jobId };
// the job row in Postgres holds the type, the scan/finding it works on, and its status.

import { ASSESSMENT_QUEUE, type QueueJobData } from '@tanaw/shared';
import { Worker } from 'bullmq';
import { env } from './config/env.js';
import { logger } from './config/logger.js';
import { prisma } from './config/prisma.js';
import { createRedisConnection } from './config/redis.js';
import { processJob } from './jobs/processJob.js';
import { runtime } from './config/runtime.js';
import { closeAssessmentEmail } from './lib/assessmentEmail.js';
import { failOrphanedJob, recoverOrphanedJobs } from './lib/recovery.js';
import { closeAbort } from './lib/abort.js';
import { closeScanLog } from './lib/scanLog.js';
import { closeQueue } from './lib/queue.js';

const connection = createRedisConnection();

const worker = new Worker<QueueJobData>(
  ASSESSMENT_QUEUE,
  async (job) => {
    logger.info('Job received', { name: job.name, job_id: job.data.jobId, attempt: job.attemptsMade + 1 });
    return processJob(job.data.jobId, { attempt: job.attemptsMade + 1, maxAttempts: job.opts.attempts ?? 1 });
  },
  { connection, concurrency: env.WORKER_CONCURRENCY },
);

let recovered = false;
worker.on('ready', () => {
  // Once per start: close jobs that failed while no worker was running.
  if (!recovered) {
    recovered = true;
    void recoverOrphanedJobs().catch((error: unknown) => logger.error('Orphaned job sweep failed', { error: (error as Error).message }));
  }
  logger.info('Worker ready', { queue: ASSESSMENT_QUEUE, concurrency: env.WORKER_CONCURRENCY });
  if (env.ALLOWED_HOSTS.length === 0) {
    logger.warn('ASSESSMENT_ALLOWED_HOSTS is empty: every tool run will be blocked');
  }
});
// Settings → Scanning can change how many jobs run at once; apply it without a restart.
const CONCURRENCY_CHECK_MS = 30_000;
const concurrencyTimer = setInterval(() => {
  void runtime()
    .then(({ worker_concurrency: n }) => {
      if (n !== worker.concurrency) {
        worker.concurrency = n;
        logger.info('Worker concurrency changed', { concurrency: n });
      }
    })
    .catch((error: unknown) => logger.warn('Could not read worker concurrency', { error: (error as Error).message }));
}, CONCURRENCY_CHECK_MS);

worker.on('failed', (job, err) => {
  logger.error('Job failed', { bull_job_id: job?.id, error: err.message });
  // processJob records its own failures; a job BullMQ gives up on (stalled too often: its worker died) isn't.
  const final = job && (job.attemptsMade >= (job.opts.attempts ?? 1) || err.name === 'UnrecoverableError');
  if (!job || !final) return;
  const reason = /stalled/i.test(err.message) ? 'The worker stopped during this job (restarted or crashed). Run it again.' : `Job failed: ${err.message}`;
  void failOrphanedJob(job.data.jobId, reason).catch((error: unknown) => {
    logger.error('Could not close the failed job', { job_id: job.data.jobId, error: (error as Error).message });
  });
});
// Redis reconnects forever; log each distinct error once instead of on every retry.
let lastError = '';
worker.on('error', (err) => {
  const code = 'code' in err && typeof err.code === 'string' ? err.code : undefined;
  const message = err.message || code || err.name;
  if (message === lastError) return;
  lastError = message;
  logger.error('Worker error (is Redis running at REDIS_URL?)', { error: message });
});
worker.on('ready', () => {
  lastError = '';
});

async function shutdown(signal: string): Promise<void> {
  logger.info('Shutting down', { signal });
  clearInterval(concurrencyTimer);
  await worker.close();
  await closeQueue();
  await closeAssessmentEmail();
  await closeScanLog();
  await closeAbort();
  await connection.quit();
  await prisma.$disconnect();
  process.exit(0);
}

process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
