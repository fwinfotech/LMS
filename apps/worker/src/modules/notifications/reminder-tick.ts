import { getClient } from '@repo/database';

import { deliverNotification } from './notification-outbox-subscriber';

/**
 * 033 — reminder planning + firing ticks (FR-009, INV-6). `planReminders` scans published, due-dated
 * assessments within a 25h horizon and writes the 24h + 1h ReminderSchedule rows for each enrolled learner
 * (idempotent via the unique (tenant,recipient,assessment,leadTime); re-planning is a safe no-op).
 * `fireDueReminders` claims due, un-fired rows (FOR UPDATE SKIP LOCKED), raises a `deadline.approaching`
 * notification through the same channel pipeline, and stamps firedAt — so a reminder fires at most once per
 * lead. The `now` is passed in (the worker mode owns the clock) so ticks are deterministic.
 */

type DbClient = ReturnType<typeof getClient>;

const LEAD_MS: Record<'h24' | 'h1', number> = { h24: 24 * 3600_000, h1: 1 * 3600_000 };
const PLAN_HORIZON_MS = 25 * 3600_000;

const uuid = (): string => globalThis.crypto.randomUUID();

export const planReminders = async (
  now: Date,
  db: DbClient = getClient('primary'),
): Promise<{ planned: number }> => {
  const horizon = new Date(now.getTime() + PLAN_HORIZON_MS);
  const assessments = await db.assessment.findMany({
    where: { published: true, deletedAt: null, dueAt: { gt: now, lte: horizon } },
    select: { id: true, tenantId: true, courseId: true, dueAt: true },
  });

  const rows: Array<{
    id: string;
    tenantId: string;
    recipientId: string;
    assessmentId: string;
    dueAt: Date;
    leadTime: string;
    fireAt: Date;
  }> = [];
  for (const a of assessments) {
    if (a.dueAt === null) continue;
    const learners = await db.enrollment.findMany({
      where: { tenantId: a.tenantId, courseId: a.courseId, status: 'active' },
      select: { learnerId: true },
    });
    for (const l of learners) {
      for (const leadTime of ['h24', 'h1'] as const) {
        const fireAt = new Date(a.dueAt.getTime() - LEAD_MS[leadTime]);
        if (fireAt.getTime() <= now.getTime()) continue;
        rows.push({
          id: uuid(),
          tenantId: a.tenantId,
          recipientId: l.learnerId,
          assessmentId: a.id,
          dueAt: a.dueAt,
          leadTime,
          fireAt,
        });
      }
    }
  }
  if (rows.length > 0) {
    await db.reminderSchedule.createMany({ data: rows, skipDuplicates: true });
  }
  return { planned: rows.length };
};

export const fireDueReminders = async (
  now: Date,
  db: DbClient = getClient('primary'),
  max = 100,
): Promise<{ fired: number }> => {
  const limit = Math.min(Math.max(max, 1), 500);
  const claimed = await db.$queryRawUnsafe<Array<{ id: string }>>(
    `SELECT id FROM "reminder_schedule"
       WHERE fired_at IS NULL AND fire_at <= $1
       ORDER BY fire_at
       LIMIT ${limit}
       FOR UPDATE SKIP LOCKED`,
    now,
  );
  if (claimed.length === 0) return { fired: 0 };

  let fired = 0;
  for (const { id } of claimed) {
    const r = await db.reminderSchedule.findUnique({ where: { id } });
    if (r === null || r.firedAt !== null) continue;
    await deliverNotification(
      db,
      r.tenantId,
      `reminder:${r.assessmentId}:${r.leadTime}:${r.recipientId}`,
      {
        recipientId: r.recipientId,
        category: 'enrollment_deadlines',
        type: 'deadline.approaching',
        vars: { assessmentId: r.assessmentId, dueAt: r.dueAt.toISOString(), leadTime: r.leadTime },
      },
    );
    await db.reminderSchedule.update({ where: { id }, data: { firedAt: now } });
    fired += 1;
  }
  return { fired };
};
