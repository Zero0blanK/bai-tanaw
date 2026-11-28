import type { JobStatus, JobType, Prisma } from '@prisma/client';
import { prisma, type Tx } from '../config/prisma.js';

export const jobRepository = {
  create(
    data: { type: JobType; ref_id: string; created_by?: string | null; payload?: Prisma.InputJsonValue },
    tx: Tx = prisma,
  ) {
    return tx.job.create({ data });
  },

  /** AI interpretations of the given scans, newest first. */
  listInterpretations(scanIds: string[]) {
    if (scanIds.length === 0) return Promise.resolve([]);
    return prisma.job.findMany({ where: { type: 'INTERPRET', ref_id: { in: scanIds } }, orderBy: { created_at: 'desc' } });
  },

  /** Jobs not finished yet that work on these scans (tool runs and AI readings). */
  listOpenForRefs(refIds: string[]) {
    return prisma.job.findMany({ where: { ref_id: { in: refIds }, status: { in: ['WAITING', 'ACTIVE'] } }, select: { id: true, type: true, ref_id: true, bull_job_id: true } });
  },

  findById(id: string) {
    return prisma.job.findUnique({ where: { id } });
  },

  setBullId(id: string, bull_job_id: string) {
    return prisma.job.update({ where: { id }, data: { bull_job_id } });
  },

  markFailed(id: string, failed_reason: string, status: JobStatus = 'FAILED') {
    return prisma.job.update({ where: { id }, data: { status, failed_reason, finished_at: new Date() } });
  },
};
