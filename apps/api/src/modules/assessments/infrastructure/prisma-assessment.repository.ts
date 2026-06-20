import { Injectable } from '@nestjs/common';
import { getClient, Prisma } from '@repo/database';
import { appendToOutbox } from '@repo/jobs';

import { Assessment, type AssessmentSnapshot } from '../domain/assessment';
import type { AssessmentRepository } from '../domain/ports';
import type { QuestionData, QuestionType } from '../domain/question';

const db = () => getClient('primary');

const row = (s: AssessmentSnapshot) => ({
  tenantId: s.tenantId,
  courseId: s.courseId,
  title: s.title,
  dueAt: s.dueAt,
  timeLimitMinutes: s.timeLimitMinutes,
  maxAttempts: s.maxAttempts,
  shuffle: s.shuffle,
  published: s.published,
  negativeMarking: s.negativeMarking,
  requireRubric: s.requireRubric,
  rubricId: s.rubricId,
  poolId: s.poolId,
  poolDrawCount: s.poolDrawCount,
});

interface AssessmentRow {
  id: string;
  tenantId: string;
  courseId: string;
  title: string;
  dueAt: Date | null;
  timeLimitMinutes: number | null;
  maxAttempts: number;
  shuffle: boolean;
  published: boolean;
  negativeMarking: boolean;
  requireRubric: boolean;
  rubricId: string | null;
  poolId: string | null;
  poolDrawCount: number | null;
  questions: {
    id: string;
    position: number;
    type: string;
    prompt: string;
    options: unknown;
    correctAnswers: unknown;
    points: number;
    weight: number;
    bankItemId: string | null;
    bankVersionId: string | null;
  }[];
}

const toSnapshot = (r: AssessmentRow): AssessmentSnapshot => ({
  id: r.id,
  tenantId: r.tenantId,
  courseId: r.courseId,
  title: r.title,
  dueAt: r.dueAt,
  timeLimitMinutes: r.timeLimitMinutes,
  maxAttempts: r.maxAttempts,
  shuffle: r.shuffle,
  published: r.published,
  negativeMarking: r.negativeMarking,
  requireRubric: r.requireRubric,
  rubricId: r.rubricId,
  poolId: r.poolId,
  poolDrawCount: r.poolDrawCount,
  questions: [...r.questions]
    .sort((a, b) => a.position - b.position)
    .map(
      (q): QuestionData => ({
        id: q.id,
        position: q.position,
        type: q.type as QuestionType,
        prompt: q.prompt,
        options: Array.isArray(q.options) ? (q.options as unknown[]) : [],
        correctAnswers: Array.isArray(q.correctAnswers) ? (q.correctAnswers as unknown[]) : [],
        points: q.points,
        weight: q.weight,
        bankItemId: q.bankItemId,
        bankVersionId: q.bankVersionId,
      }),
    ),
});

@Injectable()
export class PrismaAssessmentRepository implements AssessmentRepository {
  async create(assessment: Assessment): Promise<void> {
    const s = assessment.snapshot();
    await db().$transaction(async (tx) => {
      await tx.assessment.create({ data: { id: s.id, ...row(s) } });
      await reconcile(tx, s);
      for (const ev of assessment.pullEvents()) {
        await appendToOutbox(tx, ev, {
          aggregateType: 'Assessment',
          aggregateId: s.id,
          tenantId: s.tenantId,
        });
      }
    });
  }

  async save(assessment: Assessment): Promise<void> {
    const s = assessment.snapshot();
    await db().$transaction(async (tx) => {
      await tx.assessment.updateMany({
        where: { id: s.id, tenantId: s.tenantId, deletedAt: null },
        data: row(s),
      });
      await reconcile(tx, s);
      for (const ev of assessment.pullEvents()) {
        await appendToOutbox(tx, ev, {
          aggregateType: 'Assessment',
          aggregateId: s.id,
          tenantId: s.tenantId,
        });
      }
    });
  }

  async findById(tenantId: string, id: string): Promise<Assessment | null> {
    const r = await db().assessment.findFirst({
      where: { id, tenantId, deletedAt: null },
      include: { questions: true },
    });
    return r ? Assessment.rehydrate(toSnapshot(r)) : null;
  }

  async remove(tenantId: string, id: string, now: Date): Promise<void> {
    await db().assessment.updateMany({ where: { id, tenantId }, data: { deletedAt: now } });
  }

  async listByCourse(tenantId: string, courseId: string): Promise<AssessmentSnapshot[]> {
    const rows = await db().assessment.findMany({
      where: { tenantId, courseId, deletedAt: null },
      include: { questions: true },
      orderBy: { createdAt: 'desc' },
    });
    return rows.map(toSnapshot);
  }
}

const reconcile = async (tx: Prisma.TransactionClient, s: AssessmentSnapshot): Promise<void> => {
  const ids = s.questions.map((q) => q.id);
  await tx.question.deleteMany({
    where: { assessmentId: s.id, ...(ids.length > 0 ? { id: { notIn: ids } } : {}) },
  });
  for (const q of s.questions) {
    const data = {
      position: q.position,
      type: q.type,
      prompt: q.prompt,
      options: q.options as Prisma.InputJsonValue,
      correctAnswers: q.correctAnswers as Prisma.InputJsonValue,
      points: q.points,
      weight: q.weight,
      bankItemId: q.bankItemId,
      bankVersionId: q.bankVersionId,
    };
    const updated = await tx.question.updateMany({ where: { id: q.id, assessmentId: s.id }, data });
    if (updated.count === 0) {
      await tx.question.create({
        data: { id: q.id, tenantId: s.tenantId, assessmentId: s.id, ...data },
      });
    }
  }
};
