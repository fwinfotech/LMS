import { randomUUID } from 'node:crypto';

import { createTestClient, hasTestDb, resetDatabase } from '@repo/database/testing';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import { handleCourseCompleted } from './course-completed';

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;

/**
 * 051 — the program side of the single-owner CourseCompleted subscriber (driven by the relay). Verifies a
 * dependent member unlocks + is granted, the spanning credential issues once the required set is complete,
 * redelivery is a no-op, and an unrelated program is untouched.
 */
describe.skipIf(!hasTestDb)('051 CourseCompleted → program recompute (worker)', () => {
  const db = createTestClient();
  const handle = handleCourseCompleted(db);

  beforeEach(async () => {
    await resetDatabase(db);
  });
  afterAll(async () => {
    await db.$disconnect();
  });

  const envelope = (tenantId: string, learnerId: string, courseId: string, rowId: string) => ({
    envelopeVersion: 1 as const,
    eventType: 'CourseCompleted',
    aggregateType: 'CourseCompletion',
    aggregateId: rowId,
    tenantId,
    correlationId: rowId,
    occurredAt: new Date().toISOString(),
    payload: { learnerId, courseId, completedAt: new Date().toISOString() },
  });

  /** A published program c1→c2 (c2 requires c1), both required, learner enrolled. */
  const seed = async () => {
    const tenantId = randomUUID();
    const learnerId = randomUUID();
    const programId = randomUUID();
    const c1 = randomUUID();
    const c2 = randomUUID();
    await db.program.create({
      data: {
        id: programId,
        tenantId,
        ownerId: randomUUID(),
        title: 'T',
        lifecycleState: 'published',
        publishedAt: new Date(),
      },
    });
    await db.programMember.createMany({
      data: [
        { id: randomUUID(), tenantId, programId, courseId: c1, position: 0, required: true },
        { id: randomUUID(), tenantId, programId, courseId: c2, position: 1, required: true },
      ],
    });
    await db.programPrerequisite.create({
      data: { id: randomUUID(), tenantId, programId, courseId: c2, requiresCourseId: c1 },
    });
    await db.programEnrollment.create({
      data: { id: randomUUID(), tenantId, programId, learnerId, status: 'active' },
    });
    return { tenantId, learnerId, programId, c1, c2 };
  };

  /** Latch a course completion (the durable fact the subscriber verifies). */
  const latch = async (tenantId: string, learnerId: string, courseId: string) => {
    await db.courseCompletion.create({
      data: { id: randomUUID(), tenantId, learnerId, courseId, completedAt: new Date() },
    });
  };

  it('a CourseCompleted unlocks + grants the dependent member; the last required completion issues one credential', async () => {
    const { tenantId, learnerId, programId, c1, c2 } = await seed();

    // Complete c1: c2 unlocks + is granted via 015; no credential yet.
    await latch(tenantId, learnerId, c1);
    await handle(envelope(tenantId, learnerId, c1, randomUUID()));
    expect(await db.enrollment.count({ where: { tenantId, learnerId, courseId: c2 } })).toBe(1);
    expect(await db.programCredential.count({ where: { tenantId, learnerId, programId } })).toBe(0);

    // Complete c2 (the last required): exactly one program credential + one ProgramCompleted.
    await latch(tenantId, learnerId, c2);
    await handle(envelope(tenantId, learnerId, c2, randomUUID()));
    expect(await db.programCredential.count({ where: { tenantId, learnerId, programId } })).toBe(1);
    expect(await db.outboxEvent.count({ where: { tenantId, eventType: 'ProgramCompleted' } })).toBe(
      1,
    );
  });

  it('redelivery is a no-op: no duplicate credential, no second event', async () => {
    const { tenantId, learnerId, programId, c1, c2 } = await seed();
    await latch(tenantId, learnerId, c1);
    await latch(tenantId, learnerId, c2);

    const rowId = randomUUID();
    await handle(envelope(tenantId, learnerId, c2, rowId));
    await handle(envelope(tenantId, learnerId, c2, rowId)); // same row id → runOnce short-circuits
    await handle(envelope(tenantId, learnerId, c2, randomUUID())); // new row id, slips past runOnce

    expect(await db.programCredential.count({ where: { tenantId, learnerId, programId } })).toBe(1);
    expect(await db.outboxEvent.count({ where: { tenantId, eventType: 'ProgramCompleted' } })).toBe(
      1,
    );
  });

  it('a program that does not contain the completed course is untouched', async () => {
    const { tenantId, learnerId } = await seed();
    const unrelated = randomUUID();
    await latch(tenantId, learnerId, unrelated);
    await handle(envelope(tenantId, learnerId, unrelated, randomUUID()));
    expect(await db.programCredential.count({ where: { tenantId, learnerId } })).toBe(0);
  });

  it('GATE off the request path: a CourseCompleted with no backing latch grants/issues nothing', async () => {
    const { tenantId, learnerId, c1, c2 } = await seed();
    // no latch rows at all
    await handle(envelope(tenantId, learnerId, c1, randomUUID()));
    expect(await db.enrollment.count({ where: { tenantId, learnerId, courseId: c2 } })).toBe(0);
    expect(await db.programCredential.count({ where: { tenantId, learnerId } })).toBe(0);
  });
});
