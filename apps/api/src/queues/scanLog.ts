// Reads the live progress lines the worker writes per scan (see @tanaw/shared scanLog).

import {
  parseScanLogEntry,
  SCAN_ABORT_TTL_SECONDS,
  SCAN_LOG_MAX_LINES,
  SCAN_LOG_TTL_SECONDS,
  scanAbortKey,
  scanLogKey,
  scanLogSeqKey,
  type ScanLogEntry,
  type ScanLogLevel,
} from '@tanaw/shared';
import { Redis } from 'ioredis';
import { env } from '../config/env.js';
import { logger } from '../config/logger.js';

let redis: Redis | undefined;

function client(): Redis {
  redis ??= new Redis(env.REDIS_URL, { maxRetriesPerRequest: 1, enableOfflineQueue: true, connectTimeout: 5_000 });
  return redis;
}

/** Tells the worker to stop this scan (see the worker's watchAbort). Throws if Redis is down: the caller decides. */
export async function requestScanAbort(scanId: string): Promise<void> {
  await client().set(scanAbortKey(scanId), '1', 'EX', SCAN_ABORT_TTL_SECONDS);
}

/** Adds a line to a scan's live log, like the worker does. Never throws: a missing line must not fail the request. */
export async function appendScanLog(scanId: string, level: ScanLogLevel, msg: string): Promise<void> {
  try {
    const r = client();
    const n = await r.incr(scanLogSeqKey(scanId));
    const line = JSON.stringify({ n, t: new Date().toISOString(), level, msg: msg.slice(0, 500) });
    await r
      .multi()
      .rpush(scanLogKey(scanId), line)
      .ltrim(scanLogKey(scanId), -SCAN_LOG_MAX_LINES, -1)
      .expire(scanLogKey(scanId), SCAN_LOG_TTL_SECONDS)
      .expire(scanLogSeqKey(scanId), SCAN_LOG_TTL_SECONDS)
      .exec();
  } catch (error) {
    logger.warn('Scan log write failed', { scan_id: scanId, error: (error as Error).message });
  }
}

/** The scan's lines, oldest first. A Redis outage shows an empty log rather than failing the page. */
export async function readScanLog(scanId: string): Promise<ScanLogEntry[]> {
  try {
    const raw = await client().lrange(scanLogKey(scanId), -SCAN_LOG_MAX_LINES, -1);
    return raw.map(parseScanLogEntry).filter((e): e is ScanLogEntry => e !== null);
  } catch (error) {
    logger.warn('Scan log read failed', { scan_id: scanId, error: (error as Error).message });
    return [];
  }
}
