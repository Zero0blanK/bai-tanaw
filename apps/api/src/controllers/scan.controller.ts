import { ScanOptionsBody, ScanResultsQuery, RunAllScansBody, StartScanBody } from '@tanaw/shared';
import type { Request, Response } from 'express';
import { jobService } from '../services/job.service.js';
import { readScanLog } from '../queues/scanLog.js';
import { scanService, type ImportTool } from '../services/scan.service.js';
import { accepted, created, ok, paginationMeta } from '../utils/apiResponse.js';
import { BadRequestError } from '../utils/errors.js';
import { currentActor } from '../utils/request.js';
import { IdParams } from '../validations/common.js';

function importer(tool: ImportTool) {
  return async (req: Request, res: Response) => {
    const { id } = IdParams.parse(req.params);
    if (!req.file) throw new BadRequestError('Attach the report as multipart field "file"');
    created(res, await scanService.importReport(id, tool, req.file, currentActor(req)), 'Report imported');
  };
}

const STREAM_POLL_MS = 1000;
const STREAM_MAX_MS = 30 * 60_000;
// Each viewer holds a connection and polls Redis once a second; cap them per API process.
const MAX_STREAMS = 50;
let openStreams = 0;

export const scanController = {
  async start(req: Request, res: Response) {
    const { id } = IdParams.parse(req.params);
    accepted(res, await scanService.start(id, StartScanBody.parse(req.body), currentActor(req)), 'Scan queued');
  },

  async startAll(req: Request, res: Response) {
    const { id } = IdParams.parse(req.params);
    const out = await scanService.startAll(id, RunAllScansBody.parse(req.body ?? {}), currentActor(req));
    accepted(res, out, `${out.runs.length} tools queued${out.skipped.length ? `, ${out.skipped.length} skipped` : ''}`);
  },

  async latestAssessment(req: Request, res: Response) {
    const { id } = IdParams.parse(req.params);
    ok(res, await scanService.latestAssessment(id));
  },

  async getScanOptions(req: Request, res: Response) {
    const { id } = IdParams.parse(req.params);
    ok(res, await scanService.getScanOptions(id));
  },

  async saveScanOptions(req: Request, res: Response) {
    const { id } = IdParams.parse(req.params);
    ok(res, await scanService.saveScanOptions(id, ScanOptionsBody.parse(req.body), currentActor(req)), 'Scan options saved');
  },

  async abortAssessment(req: Request, res: Response) {
    const { id } = IdParams.parse(req.params);
    ok(res, await scanService.abortAssessment(id, currentActor(req)), 'Assessment aborted');
  },

  async assessmentLog(req: Request, res: Response) {
    const { id } = IdParams.parse(req.params);
    ok(res, await scanService.assessmentLog(id));
  },

  /**
   * Server-sent events: pushes each new live-log line of the latest run about a second after the worker writes it.
   * Sends the lines so far first, a "batch" event when a new run starts, and a comment every 15 s to keep proxies
   * from closing the connection. Ends after 30 minutes or when the client leaves; the client then reconnects.
   */
  async streamAssessmentLog(req: Request, res: Response) {
    const { id } = IdParams.parse(req.params);
    await scanService.latestBatch(id); // 404 before the stream opens, as a normal JSON error
    if (openStreams >= MAX_STREAMS) {
      res.status(503).json({ success: false, message: 'Too many live log viewers right now. Try again shortly.', data: null });
      return;
    }
    openStreams += 1;
    let closed = false;
    req.on('close', () => {
      closed = true;
    });
    res.status(200);
    res.setHeader('content-type', 'text/event-stream; charset=utf-8');
    res.setHeader('cache-control', 'no-cache, no-transform');
    res.setHeader('connection', 'keep-alive');
    res.setHeader('x-accel-buffering', 'no');
    res.flushHeaders();
    const send = (event: string, data: unknown) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);

    const started = Date.now();
    let lastBeat = Date.now();
    let batchId: string | null | undefined;
    const sent = new Map<string, number>();
    try {
      while (!closed && Date.now() - started < STREAM_MAX_MS) {
        const batch = await scanService.latestBatch(id);
        if (batch.batch_id !== batchId) {
          batchId = batch.batch_id;
          sent.clear();
          send('batch', { batch_id: batchId });
        }
        const fresh = [];
        for (const scan of batch.scans) {
          const seen = sent.get(scan.id) ?? -1;
          const lines = (await readScanLog(scan.id)).filter((l) => l.n > seen);
          if (lines.length > 0) sent.set(scan.id, Math.max(...lines.map((l) => l.n)));
          fresh.push(...lines.map((l) => ({ ...l, tool: scan.tool, scan_id: scan.id })));
        }
        for (const line of fresh.sort((a, b) => a.t.localeCompare(b.t))) send('line', line);
        if (Date.now() - lastBeat > 15_000) {
          res.write(': ping\n\n');
          lastBeat = Date.now();
        }
        await new Promise((r) => setTimeout(r, STREAM_POLL_MS));
      }
    } catch (error) {
      // Headers are sent, so the error handler can't answer any more: tell the client and close.
      if (!closed) send('error', { message: (error as Error).message.slice(0, 200) });
    } finally {
      openStreams -= 1;
      res.end();
    }
  },

  async listForTarget(req: Request, res: Response) {
    const { id } = IdParams.parse(req.params);
    ok(res, await scanService.listForTarget(id));
  },

  async get(req: Request, res: Response) {
    const { id } = IdParams.parse(req.params);
    const query = ScanResultsQuery.parse(req.query);
    const { scan, results } = await scanService.get(id, query);
    ok(res, { ...scan, results: results.items, result_counts: results.counts }, undefined, paginationMeta(query.page, query.limit, results.total));
  },

  async raw(req: Request, res: Response) {
    const { id } = IdParams.parse(req.params);
    const file = await scanService.raw(id);
    res.setHeader('content-type', file.contentType);
    res.setHeader('content-disposition', `attachment; filename="${file.filename}"`);
    res.setHeader('x-content-type-options', 'nosniff');
    res.send(file.body);
  },

  importNmap: importer('NMAP'),
  importZap: importer('ZAP'),

  async job(req: Request, res: Response) {
    const { id } = IdParams.parse(req.params);
    ok(res, await jobService.get(id));
  },
};
