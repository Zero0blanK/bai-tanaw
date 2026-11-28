// Lets a user abort a running scan. The API sets a Redis flag per scan; while a scan runs, the worker checks it every
// 2 s and aborts the scan's AbortSignal, which stops Nmap (kills the process) and ZAP (stops at its next check).

import { scanAbortKey } from '@tanaw/shared';
import { Redis } from 'ioredis';
import { env } from '../config/env.js';
import { logger } from '../config/logger.js';

export const ABORT_CHECK_MS = 2_000;

/** Thrown when the user aborted the scan; the API has already recorded it, so nothing else must be written. */
export class ScanAbortedError extends Error {
  constructor() {
    super('Aborted by a user');
    this.name = 'ScanAbortedError';
  }
}

let redis: Redis | undefined;

export async function isAbortRequested(scanId: string): Promise<boolean> {
  try {
    redis ??= new Redis(env.REDIS_URL, { maxRetriesPerRequest: 1 });
    return (await redis.exists(scanAbortKey(scanId))) === 1;
  } catch (error) {
    // Can't tell: keep scanning. The API has marked the scan aborted anyway, so its results are discarded.
    logger.warn('Abort check failed', { scan_id: scanId, error: (error as Error).message });
    return false;
  }
}

/** Watches one scan's abort flag until stop() is called. */
export function watchAbort(scanId: string): { signal: AbortSignal; stop: () => void } {
  const controller = new AbortController();
  // Unit tests have no API to abort from.
  if (env.NODE_ENV === 'test') return { signal: controller.signal, stop: () => undefined };
  const timer = setInterval(() => {
    void isAbortRequested(scanId).then((yes) => {
      if (yes && !controller.signal.aborted) controller.abort(new ScanAbortedError());
    });
  }, ABORT_CHECK_MS);
  return { signal: controller.signal, stop: () => clearInterval(timer) };
}

export async function closeAbort(): Promise<void> {
  await redis?.quit().catch(() => undefined);
  redis = undefined;
}
