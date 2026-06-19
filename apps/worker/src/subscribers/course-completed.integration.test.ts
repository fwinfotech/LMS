import { randomUUID } from 'node:crypto';

import { createTestClient, hasTestDb, resetDatabase } from '@repo/database/testing';
import type { EventEnvelope } from '@repo/jobs';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import { handleCourseCompleted } from './course-completed';

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;

const COMPLETION_ID = '00000000-0000-0000-0000-000000000001';

const envelope = (
  tenantId: string,
  learnerId: string,
  courseId: string,
  rowId: string,
): EventEnvelope => ({
  envelopeVersion: 1,
  eventType: 'CourseCompleted',
  aggregateType: 'CourseCompletion',
  aggregateId: COMPLETION_ID,
  tenantId,
  correlationId: rowId, // the relay stamps the outbox row id here → runOnce dedup key
  occurredAt: '2026-06-20T10:15:00.000Z',
  payload: { learnerId, courseId, completedAt: '2026-06-20T10:15:00.000Z' },
});

describe.skipIf(!hasTestDb)('CourseCompleted worker subscriber (034)', () => {
  const db = createTestClient();
  const handle = handleCourseCompleted(db);

  const seedLatch = async (tenantId: string, learnerId: string, courseId: string) => {
    await db.courseCompletion.create({
      data: {
        id: COMPLETION_ID,
        tenantId,
        learnerId,
        courseId,
        completedAt: new Date('2026-06-20T10:15:00.000Z'),
      },
    });
  };

  beforeEach(async () => {
    await resetDatabase(db);
  });
  afterAll(async () => {
    await db.$disconnect();
  });

  it('fans out exactly once: one certificate, one award, one notification — even on redelivery', async () => {
    const tenantId = randomUUID();
    const learnerId = randomUUID();
    const courseId = randomUUID();
    await seedLatch(tenantId, learnerId, courseId);
    const rowId = randomUUID();

    // deliver twice with the SAME row id → runOnce short-circuits the second
    await handle(envelope(tenantId, learnerId, courseId, rowId));
    await handle(envelope(tenantId, learnerId, courseId, rowId));

    expect(await db.certificate.count({ where: { tenantId, courseId, learnerId } })).toBe(1);
    expect(
      await db.gamificationAward.count({
        where: { tenantId, learnerId, sourceType: 'course_completed', sourceId: courseId },
      }),
    ).toBe(1);
    expect(
      await db.notification.count({
        where: { tenantId, recipientId: learnerId, type: 'course.completed' },
      }),
    ).toBe(1);
  });

  it('a redelivery that slips past runOnce (new row id) still double-issues nothing — each effect idempotent', async () => {
    const tenantId = randomUUID();
    const learnerId = randomUUID();
    const courseId = randomUUID();
    await seedLatch(tenantId, learnerId, courseId);

    // two DIFFERENT row ids bypass the runOnce dedup, but each effect's natural-key unique still holds
    await handle(envelope(tenantId, learnerId, courseId, randomUUID()));
    await handle(envelope(tenantId, learnerId, courseId, randomUUID()));

    expect(await db.certificate.count({ where: { tenantId, courseId, learnerId } })).toBe(1);
    expect(
      await db.gamificationAward.count({
        where: { tenantId, learnerId, sourceType: 'course_completed', sourceId: courseId },
      }),
    ).toBe(1);
  });

  it('GATE: with no backing CourseCompletion latch, the subscriber issues nothing', async () => {
    const tenantId = randomUUID();
    const learnerId = randomUUID();
    const courseId = randomUUID();
    // no seedLatch → no durable fact
    await handle(envelope(tenantId, learnerId, courseId, randomUUID()));

    expect(await db.certificate.count({ where: { tenantId, courseId, learnerId } })).toBe(0);
    expect(
      await db.gamificationAward.count({ where: { tenantId, learnerId, sourceId: courseId } }),
    ).toBe(0);
    expect(await db.notification.count({ where: { tenantId, recipientId: learnerId } })).toBe(0);
  });
});
