// Appends a live progress line to a scan's log (see @tanaw/shared scanLog). Never throws: a missing log line must not
// fail a scan, so Redis errors are logged and dropped.

import { SCAN_LOG_MAX_LINES, SCAN_LOG_TTL_SECONDS, scanLogKey, scanLogSeqKey, type ScanLogLevel } from '@tanaw/shared';
import { redact } from '@tanaw/shared/node';
import { Redis } from 'ioredis';
import { env } from '../config/env.js';
import { logger } from '../config/logger.js';

let redis: Redis | undefined;

export async function scanLog(scanId: string, level: ScanLogLevel, msg: string): Promise<void> {
  // Unit tests run without the live log; their scan ids would only litter the developer's Redis.
  if (env.NODE_ENV === 'test') return;
  try {
    // One retry, then fail: a slow Redis must not hold up the scan.
    redis ??= new Redis(env.REDIS_URL, { maxRetriesPerRequest: 1 });
    const key = scanLogKey(scanId);
    const seqKey = scanLogSeqKey(scanId);
    const n = await redis.incr(seqKey);
    // Redacted again here, whatever the caller passed: tokens, cookies and personal data never reach the log.
    const line = JSON.stringify({ n, t: new Date().toISOString(), level, msg: redact(msg.replace(/[\r\n]+/g, ' ')).slice(0, 500) });
    await redis
      .multi()
      .rpush(key, line)
      .ltrim(key, -SCAN_LOG_MAX_LINES, -1)
      .expire(key, SCAN_LOG_TTL_SECONDS)
      .expire(seqKey, SCAN_LOG_TTL_SECONDS)
      .exec();
  } catch (error) {
    logger.warn('Scan log write failed', { scan_id: scanId, error: (error as Error).message });
  }
}

export async function closeScanLog(): Promise<void> {
  await redis?.quit().catch(() => undefined);
  redis = undefined;
}
