import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

const states = vi.hoisted(() => new Map<string, string>());
const stopAllZapScans = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock('./queue.js', () => ({ getQueueJobState: vi.fn(async (id: string) => states.get(id) ?? 'unknown'), enqueueJob: vi.fn(), closeQueue: vi.fn() }));
vi.mock('../tools/zap.js', () => ({ isZapBusy: () => false, stopAllZapScans }));

const { prisma } = await import('../config/prisma.js');
const { hasTestDb, resetDb } = await import('../test/helpers.js');
const { failOrphanedJob, recoverOrphanedJobs } = await import('./recovery.js');

describe.skipIf(!hasTestDb)('orphaned job recovery', () => {
  beforeEach(async () => {
    await resetDb();
    states.clear();
    stopAllZapScans.mockClear();
  });
  afterAll(() => prisma.$disconnect());

  async function seed(tool: 'ZAP' | 'DNS', scanStatus: 'RUNNING' | 'DONE', jobStatus: 'ACTIVE' | 'COMPLETED' | 'WAITING') {
    const target = await prisma.assessmentTarget.create({ data: { name: 'T', base_url: 'http://vulnbank.org' } });
    const scan = await prisma.scan.create({ data: { target_id: target.id, tool, source: 'WORKER', status: scanStatus } });
    const job = await prisma.job.create({ data: { type: tool === 'ZAP' ? 'RUN_ZAP' : 'RUN_CHECK', ref_id: scan.id, status: jobStatus } });
    return { scan, job };
  }

  it('fails open jobs BullMQ failed or lost, with their scans, and stops the abandoned ZAP scan', async () => {
    const zap = await seed('ZAP', 'RUNNING', 'ACTIVE');
    const lost = await seed('DNS', 'RUNNING', 'WAITING');
    const alive = await seed('DNS', 'RUNNING', 'ACTIVE');
    states.set(zap.job.id, 'failed');
    states.set(alive.job.id, 'active');

    expect(await recoverOrphanedJobs()).toBe(2);
    const zapScan = await prisma.scan.findUniqueOrThrow({ where: { id: zap.scan.id } });
    expect(zapScan).toMatchObject({ status: 'FAILED', error: expect.stringMatching(/worker stopped/) });
    expect(await prisma.job.findUniqueOrThrow({ where: { id: zap.job.id } })).toMatchObject({ status: 'FAILED' });
    expect(await prisma.scan.findUniqueOrThrow({ where: { id: lost.scan.id } })).toMatchObject({ status: 'FAILED', error: expect.stringMatching(/lost/) });
    expect(await prisma.scan.findUniqueOrThrow({ where: { id: alive.scan.id } })).toMatchObject({ status: 'RUNNING' });
    expect(stopAllZapScans).toHaveBeenCalledTimes(1);

    // Running it again changes nothing.
    expect(await recoverOrphanedJobs()).toBe(0);
  });

  it('leaves finished jobs and finished scans alone', async () => {
    const done = await seed('DNS', 'DONE', 'COMPLETED');
    expect(await failOrphanedJob(done.job.id, 'x')).toBe(false);
    const half = await seed('DNS', 'DONE', 'ACTIVE');
    expect(await failOrphanedJob(half.job.id, 'worker died')).toBe(true);
    expect(await prisma.scan.findUniqueOrThrow({ where: { id: half.scan.id } })).toMatchObject({ status: 'DONE', error: null });
  });
});
