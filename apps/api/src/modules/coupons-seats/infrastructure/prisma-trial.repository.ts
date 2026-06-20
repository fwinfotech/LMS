import { Injectable } from '@nestjs/common';
import { getClient, Prisma } from '@repo/database';
import { appendToOutbox } from '@repo/jobs';

import type { TrialRecord, TrialRepository } from '../domain/ports';

const db = () => getClient('primary');

interface TrialRow {
  id: string;
  tenantId: string;
  learnerId: string;
  courseId: string;
  status: string;
  startsAt: Date;
  expiresAt: Date;
  enrollmentId: string | null;
}

const toRecord = (r: TrialRow): TrialRecord => ({
  id: r.id,
  tenantId: r.tenantId,
  learnerId: r.learnerId,
  courseId: r.courseId,
  status: r.status as 'active' | 'lapsed' | 'converted',
  startsAt: r.startsAt,
  expiresAt: r.expiresAt,
  enrollmentId: r.enrollmentId,
});

interface DueRow {
  id: string;
  tenant_id: string;
  learner_id: string;
  course_id: string;
}

@Injectable()
export class PrismaTrialRepository implements TrialRepository {
  /** Create a trial; the unique (tenant, learner, course) makes a second one a no-op (created=false). */
  async create(input: {
    id: string;
    tenantId: string;
    learnerId: string;
    courseId: string;
    startsAt: Date;
    expiresAt: Date;
  }): Promise<{ trial: TrialRecord; created: boolean }> {
    try {
      const row = await db().trial.create({
        data: {
          id: input.id,
          tenantId: input.tenantId,
          learnerId: input.learnerId,
          courseId: input.courseId,
          status: 'active',
          startsAt: input.startsAt,
          expiresAt: input.expiresAt,
        },
      });
      return { trial: toRecord(row as TrialRow), created: true };
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        const existing = await db().trial.findFirst({
          where: {
            tenantId: input.tenantId,
            learnerId: input.learnerId,
            courseId: input.courseId,
          },
        });
        if (existing) return { trial: toRecord(existing as TrialRow), created: false };
      }
      throw e;
    }
  }

  async setEnrollmentId(tenantId: string, trialId: string, enrollmentId: string): Promise<void> {
    await db().trial.updateMany({ where: { id: trialId, tenantId }, data: { enrollmentId } });
  }

  async findForLearnerCourse(
    tenantId: string,
    learnerId: string,
    courseId: string,
  ): Promise<TrialRecord | null> {
    const row = await db().trial.findFirst({ where: { tenantId, learnerId, courseId } });
    return row ? toRecord(row as TrialRow) : null;
  }

  async listForLearner(tenantId: string, learnerId: string): Promise<TrialRecord[]> {
    const rows = await db().trial.findMany({
      where: { tenantId, learnerId },
      orderBy: { createdAt: 'desc' },
    });
    return rows.map((r) => toRecord(r as TrialRow));
  }

  /** Live trial = status 'active' AND expiresAt > now (the window evaluated live, FR-012). */
  async hasLiveTrial(
    tenantId: string,
    learnerId: string,
    courseId: string,
    now: Date,
  ): Promise<boolean> {
    const n = await db().trial.count({
      where: { tenantId, learnerId, courseId, status: 'active', expiresAt: { gt: now } },
    });
    return n > 0;
  }

  /**
   * Sweep due active trials → flip to lapsed + emit TrialLapsed, idempotent + retry-safe (FR-012). Claims
   * with FOR UPDATE SKIP LOCKED inside a tx so overlapping ticks never double-emit or long-lock. No
   * auto-charge: this only materializes the lapsed state that the live access decision already reflects.
   */
  async sweepDue(now: Date): Promise<number> {
    let lapsed = 0;
    for (;;) {
      const claimed = await db().$transaction(async (tx) => {
        const due = await tx.$queryRaw<DueRow[]>(Prisma.sql`
          SELECT id, tenant_id, learner_id, course_id
          FROM trial
          WHERE status = 'active' AND expires_at <= ${now}
          ORDER BY expires_at
          LIMIT 100
          FOR UPDATE SKIP LOCKED
        `);
        if (due.length === 0) return 0;
        const ids = due.map((d) => d.id);
        await tx.trial.updateMany({ where: { id: { in: ids } }, data: { status: 'lapsed' } });
        for (const d of due) {
          await appendToOutbox(
            tx,
            {
              name: 'TrialLapsed',
              occurredAt: now,
              tenantId: d.tenant_id,
              payload: { trialId: d.id, learnerId: d.learner_id, courseId: d.course_id },
            },
            { aggregateType: 'Trial', aggregateId: d.id, tenantId: d.tenant_id },
          );
        }
        return due.length;
      });
      lapsed += claimed;
      if (claimed < 100) break;
    }
    return lapsed;
  }
}
