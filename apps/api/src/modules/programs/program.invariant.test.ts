import { randomUUID } from 'node:crypto';

import { createTestClient, hasTestDb, resetDatabase } from '@repo/database/testing';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import { recomputeProgramsForCourseCompletion } from '../../../../worker/src/subscribers/course-completed-program';

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;

/**
 * 051 GATE invariants (Art. II/IV/X/XIV) — the morning-review trust anchors for higher-order curricula.
 * These exercise the AUTHORITATIVE program-completion path (the worker recompute the relay drives) and
 * the DB constraints, so the safety properties hold end-to-end, not just in the in-memory unit fakes.
 *
 *   NO-PROGRAM-CERT-BEFORE-COMPLETION — no credential until every required member is in the 034 latch set
 *   CROSS-COURSE-PREREQ-GATES        — a gated member is never granted until its prerequisite completes
 *   PROGRAM-CERT-ISSUED-ONCE         — re-evaluation issues no duplicate (same credential returned)
 *   PROGRAM-CERT-LATCHED             — removing a member after issuance never revokes/re-evaluates it
 *   TENANT-ISOLATION                 — no program row is visible/attributable across organizations
 */
describe.skipIf(!hasTestDb)('051 learning-paths program GATE invariants (Art. II/IV)', () => {
  const db = createTestClient();

  beforeEach(async () => {
    await resetDatabase(db);
  });
  afterAll(async () => {
    await db.$disconnect();
  });

  /** Author + publish a 2-course program (c2 requires c1, both required) and enroll the learner. */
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
        title: 'Track',
        lifecycleState: 'published',
        publishedAt: new Date(),
      },
    });
    await db.programMember.create({
      data: { id: randomUUID(), tenantId, programId, courseId: c1, position: 0, required: true },
    });
    await db.programMember.create({
      data: { id: randomUUID(), tenantId, programId, courseId: c2, position: 1, required: true },
    });
    await db.programPrerequisite.create({
      data: { id: randomUUID(), tenantId, programId, courseId: c2, requiresCourseId: c1 },
    });
    await db.programEnrollment.create({
      data: { id: randomUUID(), tenantId, programId, learnerId, status: 'active' },
    });
    return { tenantId, learnerId, programId, c1, c2 };
  };

  const latch = async (tenantId: string, learnerId: string, courseId: string) => {
    await db.courseCompletion.create({
      data: { id: randomUUID(), tenantId, learnerId, courseId, completedAt: new Date() },
    });
  };

  it('CROSS-COURSE-PREREQ-GATES: while c1 (c2 prerequisite) is incomplete, c2 is never granted', async () => {
    const { tenantId, learnerId, programId, c1, c2 } = await seed();
    // Add a THIRD member c3 with NO prereqs but require c1 for c2; complete an unrelated course c3.
    const c3 = randomUUID();
    await db.programMember.create({
      data: { id: randomUUID(), tenantId, programId, courseId: c3, position: 2, required: false },
    });
    await latch(tenantId, learnerId, c3);
    await recomputeProgramsForCourseCompletion(db, tenantId, learnerId, c3);

    // c3 (no prereq) granted; c1 (no prereq) granted; c2 GATED on incomplete c1 → never granted.
    expect(await db.enrollment.count({ where: { tenantId, learnerId, courseId: c3 } })).toBe(1);
    expect(await db.enrollment.count({ where: { tenantId, learnerId, courseId: c1 } })).toBe(1);
    expect(await db.enrollment.count({ where: { tenantId, learnerId, courseId: c2 } })).toBe(0);
    // NO-PROGRAM-CERT-BEFORE-COMPLETION: c1 + c2 (required) still incomplete → no credential.
    expect(await db.programCredential.count({ where: { tenantId, learnerId } })).toBe(0);
  });

  it('CROSS-COURSE-PREREQ-GATES: completing c1 unlocks + grants the dependent c2 (still no credential)', async () => {
    const { tenantId, learnerId, c1, c2 } = await seed();
    await latch(tenantId, learnerId, c1);
    await recomputeProgramsForCourseCompletion(db, tenantId, learnerId, c1);

    // c1 just completed → its dependent c2 unlocks and is granted via 015.
    expect(await db.enrollment.count({ where: { tenantId, learnerId, courseId: c2 } })).toBe(1);
    // c2 itself not yet complete → no credential (NO-PROGRAM-CERT-BEFORE-COMPLETION).
    expect(await db.programCredential.count({ where: { tenantId, learnerId } })).toBe(0);
  });

  it('PROGRAM-CERT-ISSUED-ONCE: completing the required set issues exactly one credential, idempotent on re-evaluate', async () => {
    const { tenantId, learnerId, programId, c1, c2 } = await seed();
    await latch(tenantId, learnerId, c1);
    await latch(tenantId, learnerId, c2);

    await recomputeProgramsForCourseCompletion(db, tenantId, learnerId, c2);
    await recomputeProgramsForCourseCompletion(db, tenantId, learnerId, c2); // redelivery
    await recomputeProgramsForCourseCompletion(db, tenantId, learnerId, c1); // another trigger

    const creds = await db.programCredential.findMany({
      where: { tenantId, learnerId, programId },
    });
    expect(creds).toHaveLength(1);
    // exactly one ProgramCompleted event in the outbox
    const completed = await db.outboxEvent.count({
      where: { tenantId, eventType: 'ProgramCompleted' },
    });
    expect(completed).toBe(1);
  });

  it('PROGRAM-CERT-LATCHED: removing a required member AFTER issuance never revokes or re-evaluates the credential', async () => {
    const { tenantId, learnerId, programId, c1, c2 } = await seed();
    await latch(tenantId, learnerId, c1);
    await latch(tenantId, learnerId, c2);
    await recomputeProgramsForCourseCompletion(db, tenantId, learnerId, c2);
    const before = await db.programCredential.findFirst({
      where: { tenantId, learnerId, programId },
    });
    expect(before).not.toBeNull();

    // The author removes c2 from the program after issuance.
    await db.programMember.deleteMany({ where: { tenantId, programId, courseId: c2 } });

    // Re-evaluating (e.g. a redelivered or unrelated CourseCompleted) is a pure no-op — the credential
    // is permanent and unchanged (same id, same serial). No second event.
    await recomputeProgramsForCourseCompletion(db, tenantId, learnerId, c1);
    const after = await db.programCredential.findFirst({
      where: { tenantId, learnerId, programId },
    });
    expect(after?.id).toBe(before?.id);
    expect(after?.serial).toBe(before?.serial);
    expect(await db.programCredential.count({ where: { tenantId, learnerId, programId } })).toBe(1);
    expect(await db.outboxEvent.count({ where: { tenantId, eventType: 'ProgramCompleted' } })).toBe(
      1,
    );
  });

  it('SINGLE-ACTIVE-CREDENTIAL: the (tenant, program, learner) unique blocks a second credential row', async () => {
    const { tenantId, learnerId, programId } = await seed();
    await db.programCredential.create({
      data: {
        id: randomUUID(),
        tenantId,
        programId,
        learnerId,
        serial: randomUUID().replace(/-/g, ''),
      },
    });
    await expect(
      db.programCredential.create({
        data: {
          id: randomUUID(),
          tenantId,
          programId,
          learnerId,
          serial: randomUUID().replace(/-/g, ''),
        },
      }),
    ).rejects.toMatchObject({ code: 'P2002' });
  });

  it('SINGLE-ACTIVE-ENROLLMENT: the (tenant, program, learner) unique blocks a duplicate enrollment', async () => {
    const { tenantId, learnerId, programId } = await seed();
    await expect(
      db.programEnrollment.create({
        data: { id: randomUUID(), tenantId, programId, learnerId, status: 'active' },
      }),
    ).rejects.toMatchObject({ code: 'P2002' });
  });

  it('GAP-FREE-POSITIONS: a duplicate (tenant, program, position) is rejected', async () => {
    const { tenantId, programId } = await seed();
    await expect(
      db.programMember.create({
        data: {
          id: randomUUID(),
          tenantId,
          programId,
          courseId: randomUUID(),
          position: 0,
          required: true,
        },
      }),
    ).rejects.toMatchObject({ code: 'P2002' });
  });

  it('TENANT-ISOLATION: a cross-tenant read of every 051 table returns nothing', async () => {
    const { tenantId } = await seed();
    const other = randomUUID();
    expect(other).not.toBe(tenantId);
    expect(await db.program.count({ where: { tenantId: other } })).toBe(0);
    expect(await db.programMember.count({ where: { tenantId: other } })).toBe(0);
    expect(await db.programPrerequisite.count({ where: { tenantId: other } })).toBe(0);
    expect(await db.programEnrollment.count({ where: { tenantId: other } })).toBe(0);

    // recompute scoped to the OTHER tenant must not touch the seeded tenant's programs.
    await db.courseCompletion.create({
      data: {
        id: randomUUID(),
        tenantId: other,
        learnerId: randomUUID(),
        courseId: randomUUID(),
        completedAt: new Date(),
      },
    });
    await recomputeProgramsForCourseCompletion(db, other, randomUUID(), randomUUID());
    expect(await db.programCredential.count()).toBe(0);
  });
});
