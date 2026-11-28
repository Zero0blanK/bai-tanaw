// Live progress lines for a scan. The worker appends them to a capped Redis list per scan; the API reads the lists
// of the latest assessment run for the "Live log" box. Lines are short status text, never tool output or secrets.

export const SCAN_LOG_MAX_LINES = 300;
export const SCAN_LOG_TTL_SECONDS = 7 * 24 * 3600;
export const SCAN_LOG_LEVELS = ['info', 'warn', 'error'] as const;
export type ScanLogLevel = (typeof SCAN_LOG_LEVELS)[number];

export interface ScanLogEntry {
  /** Per-scan line number, 1, 2, 3…: lets the live stream send only lines it hasn't sent yet. */
  n: number;
  /** ISO time the worker wrote the line. */
  t: string;
  level: ScanLogLevel;
  msg: string;
}

export const scanLogKey = (scanId: string) => `tanaw:scan-log:${scanId}`;
export const scanLogSeqKey = (scanId: string) => `tanaw:scan-log-seq:${scanId}`;
/** Set by the API when a user aborts a run; the worker stops that scan's tool when it sees it. */
export const scanAbortKey = (scanId: string) => `tanaw:scan-abort:${scanId}`;
export const SCAN_ABORT_TTL_SECONDS = 3600;

/** Parses one stored line; anything malformed is dropped rather than shown. */
export function parseScanLogEntry(raw: string): ScanLogEntry | null {
  try {
    const v = JSON.parse(raw) as Partial<ScanLogEntry>;
    if (typeof v.t !== 'string' || typeof v.msg !== 'string' || !(SCAN_LOG_LEVELS as readonly string[]).includes(String(v.level))) return null;
    // Lines written before numbering existed get 0 and are only shown in the first batch.
    const n = typeof v.n === 'number' && Number.isInteger(v.n) && v.n > 0 ? v.n : 0;
    return { n, t: v.t, level: v.level as ScanLogLevel, msg: v.msg.slice(0, 500) };
  } catch {
    return null;
  }
}
