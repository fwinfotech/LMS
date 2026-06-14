import { Injectable } from '@nestjs/common';
import { getClient, Prisma } from '@repo/database';
import { appendToOutbox } from '@repo/jobs';

import {
  type AnswerEntry,
  Submission,
  type SubmissionSnapshot,
  type SubmissionStatus,
} from '../domain/submission';

const db = () => getClient('primary');

export const SUBMISSION_REPOSITORY = Symbol('SUBMISSION_REPOSITORY');

export interface SubmissionRepository {
  create(submission: Submission): Promise<void>;
  save(submission: Submission): Promise<void>;
  findById(tenantId: string, id: string): Promise<Submission | null>;
  countAttempts(tenantId: string, assessmentId: string, learnerId: string): Promise<number>;
  listByLearner(
    tenantId: string,
    assessmentId: string,
    learnerId: string,
  ): Promise<SubmissionSnapshot[]>;
  listByAssessment(tenantId: string, assessmentId: string): Promise<SubmissionSnapshot[]>;
}

const rowOf = (s: SubmissionSnapshot) => ({
  tenantId: s.tenantId,
  assessmentId: s.assessmentId,
  courseId: s.courseId,
  learnerId: s.learnerId,
  attemptNumber: s.attemptNumber,
  answers: s.answers as unknown as Prisma.InputJsonValue,
  fileAssetIds: s.fileAssetIds as unknown as Prisma.InputJsonValue,
  status: s.status,
  score: s.score,
  maxScore: s.maxScore,
  feedback: s.feedback,
  gradedAt: s.gradedAt,
  gradedBy: s.gradedBy,
  submittedAt: s.submittedAt,
});

const toSnapshot = (r: {
  id: string;
  tenantId: string;
  assessmentId: string;
  courseId: string;
  learnerId: string;
  attemptNumber: number;
  answers: unknown;
  fileAssetIds: unknown;
  status: string;
  score: number | null;
  maxScore: number | null;
  feedback: string | null;
  gradedAt: Date | null;
  gradedBy: string | null;
  submittedAt: Date;
}): SubmissionSnapshot => ({
  id: r.id,
  tenantId: r.tenantId,
  assessmentId: r.assessmentId,
  courseId: r.courseId,
  learnerId: r.learnerId,
  attemptNumber: r.attemptNumber,
  answers: Array.isArray(r.answers) ? (r.answers as AnswerEntry[]) : [],
  fileAssetIds: Array.isArray(r.fileAssetIds) ? (r.fileAssetIds as string[]) : [],
  status: r.status as SubmissionStatus,
  score: r.score,
  maxScore: r.maxScore,
  feedback: r.feedback,
  gradedAt: r.gradedAt,
  gradedBy: r.gradedBy,
  submittedAt: r.submittedAt,
});

@Injectable()
export class PrismaSubmissionRepository implements SubmissionRepository {
  async create(submission: Submission): Promise<void> {
    const s = submission.snapshot();
    await db().$transaction(async (tx) => {
      await tx.submission.create({ data: { id: s.id, ...rowOf(s) } });
      for (const ev of submission.pullEvents()) {
        await appendToOutbox(tx, ev, {
          aggregateType: 'Submission',
          aggregateId: s.id,
          tenantId: s.tenantId,
        });
      }
    });
  }

  async save(submission: Submission): Promise<void> {
    const s = submission.snapshot();
    await db().$transaction(async (tx) => {
      await tx.submission.updateMany({ where: { id: s.id, tenantId: s.tenantId }, data: rowOf(s) });
      for (const ev of submission.pullEvents()) {
        await appendToOutbox(tx, ev, {
          aggregateType: 'Submission',
          aggregateId: s.id,
          tenantId: s.tenantId,
        });
      }
    });
  }

  async findById(tenantId: string, id: string): Promise<Submission | null> {
    const r = await db().submission.findFirst({ where: { id, tenantId } });
    return r ? Submission.rehydrate(toSnapshot(r)) : null;
  }

  async countAttempts(tenantId: string, assessmentId: string, learnerId: string): Promise<number> {
    return db().submission.count({ where: { tenantId, assessmentId, learnerId } });
  }

  async listByLearner(
    tenantId: string,
    assessmentId: string,
    learnerId: string,
  ): Promise<SubmissionSnapshot[]> {
    const rows = await db().submission.findMany({
      where: { tenantId, assessmentId, learnerId },
      orderBy: { attemptNumber: 'asc' },
    });
    return rows.map(toSnapshot);
  }

  async listByAssessment(tenantId: string, assessmentId: string): Promise<SubmissionSnapshot[]> {
    const rows = await db().submission.findMany({
      where: { tenantId, assessmentId },
      orderBy: { submittedAt: 'desc' },
    });
    return rows.map(toSnapshot);
  }
}
