// Emails the result of a full assessment once every part of it has finished: all tool scans of the run (same
// batch_id) and every automatic AI reading of them. It runs in the worker, so nobody's browser needs to be open.
// Off until SMTP_HOST is set. One email per run: a Redis key claims the run, so two jobs finishing at once can't
// both send it.

import type { Prisma } from '@prisma/client';
import type { EmailSettings } from '@tanaw/shared/node';
import nodemailer, { type Transporter } from 'nodemailer';
import { env } from '../config/env.js';
import { loadEmail } from '../config/runtime.js';
import { logger } from '../config/logger.js';
import { prisma } from '../config/prisma.js';
import { createRedisConnection } from '../config/redis.js';

export interface AssessmentEmail {
  to: string[];
  subject: string;
  text: string;
}

export interface NotifyDeps {
  send: (mail: AssessmentEmail) => Promise<void>;
  /** True only for the first caller per batch. */
  claim: (batchId: string) => Promise<boolean>;
}

export type NotifyOutcome = { sent: true; to: string[] } | { sent: false; reason: string };

const SEVERITIES = ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW', 'INFO', 'UNRATED'] as const;
const CLAIM_TTL_SECONDS = 30 * 24 * 3600;
const SMTP_TIMEOUT_MS = 30_000;

/** A transport for the settings in use now (Settings → Email, else .env), closed after the one email. */
function createTransport(s: EmailSettings): Transporter {
  return nodemailer.createTransport({
    host: s.host ?? undefined,
    port: s.port,
    secure: s.secure,
    ...(s.user ? { auth: { user: s.user, pass: s.pass ?? '' } } : {}),
    connectionTimeout: SMTP_TIMEOUT_MS,
    greetingTimeout: SMTP_TIMEOUT_MS,
    socketTimeout: SMTP_TIMEOUT_MS,
  });
}

let redis: ReturnType<typeof createRedisConnection> | undefined;
const defaultDeps: NotifyDeps = {
  async send(mail) {
    const { settings } = await loadEmail();
    const transport = createTransport(settings);
    try {
      await transport.sendMail({ from: settings.from, to: mail.to, subject: mail.subject, text: mail.text });
    } finally {
      transport.close();
    }
  },
  async claim(batchId) {
    redis ??= createRedisConnection();
    return (await redis.set(`tanaw:assessment-email:${batchId}`, '1', 'EX', CLAIM_TTL_SECONDS, 'NX')) === 'OK';
  },
};

export async function closeAssessmentEmail(): Promise<void> {
  await redis?.quit();
  redis = undefined;
}

/** Strips line breaks so a target name or error can't add mail headers or fake lines. */
const oneLine = (s: string) => s.replace(/[\r\n]+/g, ' ').trim();

function batchIdOf(params: Prisma.JsonValue | null): string | null {
  if (!params || typeof params !== 'object' || Array.isArray(params)) return null;
  const id = (params as Record<string, unknown>).batch_id;
  return typeof id === 'string' && id.length > 0 ? id : null;
}

/** Called after every job. Sends the email only when this job was the last open part of an assessment run. */
export async function notifyAssessmentDone(jobId: string, deps: NotifyDeps = defaultDeps): Promise<NotifyOutcome> {
  const email = await loadEmail();
  if (!email.settings.enabled || !email.settings.host) return { sent: false, reason: email.problem ?? 'assessment emails are off' };

  const job = await prisma.job.findUnique({ where: { id: jobId }, select: { type: true, ref_id: true } });
  if (!job) return { sent: false, reason: 'job not found' };
  // REMEDIATE works on a finding, not on a scan of the run.
  if (job.type === 'REMEDIATE') return { sent: false, reason: 'not part of an assessment run' };

  const scan = await prisma.scan.findUnique({ where: { id: job.ref_id }, select: { params: true } });
  const batchId = batchIdOf(scan?.params ?? null);
  if (!batchId) return { sent: false, reason: 'single scan, not a full assessment' };

  const scans = await prisma.scan.findMany({
    where: { params: { path: ['batch_id'], equals: batchId } },
    select: {
      id: true,
      tool: true,
      status: true,
      error: true,
      target: { select: { id: true, name: true, base_url: true } },
      starter: { select: { email: true, is_active: true } },
    },
    orderBy: { created_at: 'asc' },
  });
  const first = scans[0];
  if (!first) return { sent: false, reason: 'run has no scans' };
  if (scans.some((s) => s.status === 'QUEUED' || s.status === 'RUNNING')) return { sent: false, reason: 'scans still running' };

  const scanIds = scans.map((s) => s.id);
  const aiOpen = await prisma.job.count({ where: { type: 'INTERPRET', ref_id: { in: scanIds }, status: { in: ['WAITING', 'ACTIVE'] } } });
  if (aiOpen > 0) return { sent: false, reason: 'AI still reading results' };

  const to = [...new Set([...(first.starter?.is_active ? [first.starter.email] : []), ...email.settings.notify_to].map((e) => e.toLowerCase()))];
  if (to.length === 0) return { sent: false, reason: 'no recipient' };

  if (!(await deps.claim(batchId))) return { sent: false, reason: 'already sent' };

  const findings = await prisma.finding.findMany({ where: { scan_id: { in: scanIds } }, select: { final_severity: true, ai_severity: true } });
  const bySeverity = new Map<string, number>();
  for (const f of findings) {
    const sev = f.final_severity ?? f.ai_severity ?? 'UNRATED';
    bySeverity.set(sev, (bySeverity.get(sev) ?? 0) + 1);
  }

  const target = first.target;
  const failed = scans.filter((s) => s.status === 'FAILED').length;
  const link = new URL(`/targets/${target.id}`, env.WEB_URL).toString();
  const text = [
    `The assessment of ${oneLine(target.name)} (${target.base_url}) has finished.`,
    '',
    'Tools:',
    ...scans.map((s) => `  - ${s.tool}: ${s.status}${s.status === 'FAILED' && s.error ? ` (${oneLine(s.error).slice(0, 200)})` : ''}`),
    '',
    `New findings to verify: ${findings.length}`,
    ...SEVERITIES.filter((s) => bySeverity.has(s)).map((s) => `  - ${s}: ${bySeverity.get(s)}`),
    '',
    'Tools and the AI only suggest. Open the target to confirm or reject each finding:',
    link,
  ].join('\n');
  const status = failed > 0 ? `Assessment finished, ${failed} tool${failed > 1 ? 's' : ''} failed` : 'Assessment finished';
  const subject = `${status}: ${oneLine(target.name).slice(0, 120)}`;

  try {
    await deps.send({ to, subject, text });
  } catch (error) {
    // The run is claimed, so it is not retried; the results are still in the app.
    logger.error('Assessment email failed', { batch_id: batchId, error: (error as Error).message });
    return { sent: false, reason: 'SMTP send failed' };
  }
  logger.info('Assessment email sent', { batch_id: batchId, recipients: to.length, findings: findings.length });
  return { sent: true, to };
}
