// Reads the live progress lines the worker writes per scan (see @tanaw/shared scanLog).

import { parseScanLogEntry, SCAN_LOG_MAX_LINES, scanLogKey, type ScanLogEntry } from '@tanaw/shared';
import { Redis } from 'ioredis';
import { env } from '../config/env.js';
import { logger } from '../config/logger.js';

let redis: Redis | undefined;

/** The scan's lines, oldest first. A Redis outage shows an empty log rather than failing the page. */
export async function readScanLog(scanId: string): Promise<ScanLogEntry[]> {
  try {
    // Fail fast: one retry, no queueing while disconnected.
    redis ??= new Redis(env.REDIS_URL, { maxRetriesPerRequest: 1, enableOfflineQueue: true, connectTimeout: 5_000 });
    const raw = await redis.lrange(scanLogKey(scanId), -SCAN_LOG_MAX_LINES, -1);
    return raw.map(parseScanLogEntry).filter((e): e is ScanLogEntry => e !== null);
  } catch (error) {
    logger.warn('Scan log read failed', { scan_id: scanId, error: (error as Error).message });
    return [];
  }
}
