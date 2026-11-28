import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../config/prisma.js';
import { hasTestDb, resetDb } from '../test/helpers.js';
import { notifyAssessmentDone, type AssessmentEmail, type NotifyDeps } from './assessmentEmail.js';

describe.skipIf(!hasTestDb)('notifyAssessmentDone', () => {
  beforeEach(() => resetDb());
  afterAll(() => prisma.$disconnect());

  function fakeDeps() {
    const sent: AssessmentEmail[] = [];
    const claimed = new Set<string>();
    const deps: NotifyDeps = {
      send: async (mail) => {
        sent.push(mail);
      },
      claim: async (id) => {
        if (claimed.has(id)) return false;
        claimed.add(id);
        return true;
      },
    };
    return { deps, sent };
  }

  async function seedRun() {
    const user = await prisma.user.create({ data: { email: 'Lead@Tanaw.test', name: 'Lead', role: 'ASSESSOR', password_hash: 'x' } });
    const target = await prisma.assessmentTarget.create({ data: { name: 'VulnBank\r\nBcc: x@evil.test', base_url: 'http://vulnbank.org', created_by: user.id } });
    const params = { url: 'http://vulnbank.org/', batch_id: 'batch-1' };
    const http = await prisma.scan.create({ data: { target_id: target.id, tool: 'HTTP_CHECK', source: 'WORKER', status: 'DONE', params, started_by: user.id } });
    const zap = await prisma.scan.create({ data: { target_id: target.id, tool: 'ZAP', source: 'WORKER', status: 'RUNNING', params, started_by: user.id } });
    const httpJob = await prisma.job.create({ data: { type: 'RUN_CHECK', ref_id: http.id, status: 'COMPLETED', created_by: user.id } });
    await prisma.finding.create({
      data: { target_id: target.id, scan_id: http.id, title: 'Missing CSP', category: 'SECURITY_CONFIG', description: 'd', affected_asset: 'a', source: 'TOOL', ai_severity: 'MEDIUM' },
    });
    return { user, target, http, zap, httpJob };
  }

  it('waits for every scan and AI reading, then sends one email', async () => {
    const { deps, sent } = fakeDeps();
    const { zap, httpJob, target } = await seedRun();

    expect(await notifyAssessmentDone(httpJob.id, deps)).toEqual({ sent: false, reason: 'scans still running' });

    await prisma.scan.update({ where: { id: zap.id }, data: { status: 'FAILED', error: 'ZAP API down\nretry' } });
    const ai = await prisma.job.create({ data: { type: 'INTERPRET', ref_id: zap.id, status: 'WAITING' } });
    expect(await notifyAssessmentDone(httpJob.id, deps)).toEqual({ sent: false, reason: 'AI still reading results' });

    await prisma.job.update({ where: { id: ai.id }, data: { status: 'COMPLETED' } });
    expect(await notifyAssessmentDone(ai.id, deps)).toEqual({ sent: true, to: ['lead@tanaw.test'] });
    expect(await notifyAssessmentDone(httpJob.id, deps)).toEqual({ sent: false, reason: 'already sent' });

    expect(sent).toHaveLength(1);
    const mail = sent[0]!;
    expect(mail.subject).toBe('Assessment finished, 1 tool failed: VulnBank Bcc: x@evil.test');
    expect(mail.text).toContain('HTTP_CHECK: DONE');
    expect(mail.text).toContain('ZAP: FAILED (ZAP API down retry)');
    expect(mail.text).toContain('New findings to verify: 1');
    expect(mail.text).toContain('MEDIUM: 1');
    expect(mail.text).toContain(`http://localhost:3000/targets/${target.id}`);
  });

  it('ignores single scans that are not part of a full assessment', async () => {
    const { deps, sent } = fakeDeps();
    const target = await prisma.assessmentTarget.create({ data: { name: 'T', base_url: 'http://vulnbank.org' } });
    const scan = await prisma.scan.create({ data: { target_id: target.id, tool: 'DNS', source: 'WORKER', status: 'DONE', params: { host: 'vulnbank.org' } } });
    const job = await prisma.job.create({ data: { type: 'RUN_CHECK', ref_id: scan.id, status: 'COMPLETED' } });
    expect(await notifyAssessmentDone(job.id, deps)).toEqual({ sent: false, reason: 'single scan, not a full assessment' });
    expect(sent).toHaveLength(0);
  });
});
