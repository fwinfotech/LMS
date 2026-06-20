import { Injectable } from '@nestjs/common';
import { getClient } from '@repo/database';

import type { ReminderSourcePort } from '../domain/ports';

const db = () => getClient('primary');

/**
 * 033 — ReminderSource adapter. Yields the (assessment, dueAt, enrolled-learner) tuples whose due date
 * falls within the planning horizon, joining 017 published due-dated assessments to 015 active
 * enrollments of the same course. The ScheduleReminders use case turns each into 24h/1h ReminderSchedule
 * rows (idempotent via the unique key), so re-running the planner never double-schedules.
 */
@Injectable()
export class PrismaReminderSourceAdapter implements ReminderSourcePort {
  async upcoming(
    now: Date,
    horizon: Date,
  ): Promise<Array<{ tenantId: string; assessmentId: string; dueAt: Date; recipientId: string }>> {
    const assessments = await db().assessment.findMany({
      where: {
        published: true,
        deletedAt: null,
        dueAt: { gt: now, lte: horizon },
      },
      select: { id: true, tenantId: true, courseId: true, dueAt: true },
    });
    if (assessments.length === 0) return [];

    const out: Array<{
      tenantId: string;
      assessmentId: string;
      dueAt: Date;
      recipientId: string;
    }> = [];
    for (const a of assessments) {
      if (a.dueAt === null) continue;
      const learners = await db().enrollment.findMany({
        where: { tenantId: a.tenantId, courseId: a.courseId, status: 'active' },
        select: { learnerId: true },
      });
      for (const l of learners) {
        out.push({
          tenantId: a.tenantId,
          assessmentId: a.id,
          dueAt: a.dueAt,
          recipientId: l.learnerId,
        });
      }
    }
    return out;
  }
}
