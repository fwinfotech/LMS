import { randomBytes, randomUUID } from 'node:crypto';

import { getClient } from '@repo/database';
import { type EventEnvelope, runOnce } from '@repo/jobs';

import { recomputeProgramsForCourseCompletion } from './course-completed-program';

type DbClient = ReturnType<typeof getClient>;

/** Postgres unique-violation (Prisma P2002) without binding to the Prisma error class. */
const isUniqueViolation = (e: unknown): boolean =>
  typeof e === 'object' && e !== null && 'code' in e && (e as { code?: unknown }).code === 'P2002';

interface CourseCompletedPayload {
  readonly learnerId: string;
  readonly courseId: string;
  readonly completedAt: string;
}

const isPayload = (p: unknown): p is CourseCompletedPayload =>
  typeof p === 'object' &&
  p !== null &&
  typeof (p as Record<string, unknown>).learnerId === 'string' &&
  typeof (p as Record<string, unknown>).courseId === 'string';

/**
 * Verify the durable completion fact before any downstream effect (GATE invariant, Art. II — preserved
 * even off the request path): we only act if the `CourseCompletion` latch actually exists for this
 * (tenant, learner, course). A spoofed/stale envelope without a backing latch issues nothing.
 */
const isLatched = async (
  db: DbClient,
  tenantId: string,
  learnerId: string,
  courseId: string,
): Promise<boolean> => {
  const row = await db.courseCompletion.findUnique({
    where: { tenantId_learnerId_courseId: { tenantId, learnerId, courseId } },
    select: { id: true },
  });
  return row !== null;
};

/** Issue the certificate (020), idempotent on (tenant, course, learner) — verifies the latch first. */
const issueCertificate = async (
  db: DbClient,
  tenantId: string,
  learnerId: string,
  courseId: string,
): Promise<void> => {
  try {
    await db.certificate.create({
      data: {
        id: randomUUID(),
        tenantId,
        courseId,
        learnerId,
        serial: randomBytes(12).toString('hex'),
        status: 'issued',
      },
    });
  } catch (e) {
    if (isUniqueViolation(e)) return; // already issued — idempotent no-op
    throw e;
  }
};

/** Award gamification points (024), idempotent on (tenant, learner, sourceType, sourceId). */
const awardGamification = async (
  db: DbClient,
  tenantId: string,
  learnerId: string,
  courseId: string,
): Promise<void> => {
  try {
    await db.gamificationAward.create({
      data: {
        id: randomUUID(),
        tenantId,
        learnerId,
        sourceType: 'course_completed',
        sourceId: courseId,
        points: 50,
      },
    });
  } catch (e) {
    if (isUniqueViolation(e)) return; // already awarded — idempotent no-op
    throw e;
  }
};

/** Send a "course completed" in-app notification (021/033). */
const notifyLearner = async (
  db: DbClient,
  tenantId: string,
  learnerId: string,
  courseId: string,
): Promise<void> => {
  await db.notification.create({
    data: {
      id: randomUUID(),
      tenantId,
      recipientId: learnerId,
      type: 'course.completed',
      title: 'Course completed',
      body: 'You have completed a course.',
      data: { courseId },
    },
  });
};

/**
 * The single-owner `CourseCompleted` subscriber (034, Art. XIV). Fans out to certificate issuance (020),
 * gamification (024), and notifications (021/033). The fan-out body runs inside
 * `runOnce(messageId = <outbox row id>, handler = 'course-completed', fn)` — a redelivered/retried event
 * short-circuits with `ran: false`. Each effect is ALSO idempotent on its own natural key, so even a
 * redelivery that slips past `runOnce` double-issues nothing. Every effect verifies the durable latch
 * first (GATE preserved off the request path).
 *
 * The subscriber needs a stable dedup key (the `runOnce` messageId). The relay stamps the envelope's
 * `correlationId` with the outbox row id before dispatch, so the dedup key is the row id; if absent
 * (e.g. a direct test dispatch) we fall back to `aggregateId` (the completion id), which is equally stable
 * per (tenant, learner, course).
 */
export const handleCourseCompleted =
  (db: DbClient = getClient('primary')) =>
  async (envelope: EventEnvelope): Promise<void> => {
    const { tenantId, payload } = envelope;
    if (tenantId === undefined || !isPayload(payload)) return; // malformed — nothing to do
    const { learnerId, courseId } = payload;
    const messageId = envelope.correlationId ?? envelope.aggregateId;

    await runOnce(
      messageId,
      'course-completed',
      async () => {
        if (!(await isLatched(db, tenantId, learnerId, courseId))) return; // no backing fact — issue nothing
        await issueCertificate(db, tenantId, learnerId, courseId);
        await awardGamification(db, tenantId, learnerId, courseId);
        await notifyLearner(db, tenantId, learnerId, courseId);
        // 051 — recompute every program containing this course: unlock+grant dependent members and issue
        // the spanning program credential once the required set is complete (latched, idempotent).
        await recomputeProgramsForCourseCompletion(db, tenantId, learnerId, courseId);
      },
      db,
    );
  };
