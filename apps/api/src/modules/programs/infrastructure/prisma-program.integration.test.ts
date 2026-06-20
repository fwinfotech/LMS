import { randomUUID } from 'node:crypto';

import { createTestClient, hasTestDb, resetDatabase } from '@repo/database/testing';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import { Program } from '../domain/program';
import { PrismaProgramRepository } from './prisma-program.repository';
import { PrismaProgramCredentialRepository } from './prisma-program-credential.repository';
import { PrismaProgramEnrollmentRepository } from './prisma-program-enrollment.repository';
import { CourseCompletionAdapter, CourseLookupAdapter } from './program-adapters';

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;

describe.skipIf(!hasTestDb)('051 Prisma program repos (Postgres)', () => {
  const db = createTestClient();
  const repo = new PrismaProgramRepository();
  const enrollmentRepo = new PrismaProgramEnrollmentRepository();
  const credentialRepo = new PrismaProgramCredentialRepository();

  beforeEach(async () => {
    await resetDatabase(db);
  });
  afterAll(async () => {
    await db.$disconnect();
  });

  const makeProgram = (tenantId: string): Program =>
    Program.create({ id: randomUUID(), tenantId, ownerId: randomUUID(), title: 'Track' });

  it('persists members gap-free and publish appends exactly one ProgramPublished', async () => {
    const tenantId = randomUUID();
    const program = makeProgram(tenantId);
    await repo.create(program);
    const c1 = randomUUID();
    const c2 = randomUUID();
    await repo.replaceMembers(tenantId, program.id, [
      { courseId: c1, position: 0, required: true },
      { courseId: c2, position: 1, required: false },
    ]);

    const detail = await repo.findDetail(tenantId, program.id);
    expect(detail?.program.snapshot().members).toEqual([
      { courseId: c1, position: 0, required: true },
      { courseId: c2, position: 1, required: false },
    ]);

    // publish via the aggregate → save appends the event in the same tx.
    detail!.program.publish(new Date());
    await repo.save(detail!.program);
    expect(await db.outboxEvent.count({ where: { tenantId, eventType: 'ProgramPublished' } })).toBe(
      1,
    );
    const reread = await repo.findById(tenantId, program.id);
    expect(reread?.lifecycleState).toBe('published');
  });

  it('replaceCompetencies replaces cleanly (no orphan competency-course rows)', async () => {
    const tenantId = randomUUID();
    const program = makeProgram(tenantId);
    await repo.create(program);
    const c1 = randomUUID();
    await repo.replaceMembers(tenantId, program.id, [
      { courseId: c1, position: 0, required: true },
    ]);
    await repo.replaceCompetencies(tenantId, program.id, [{ name: 'A', courseIds: [c1] }]);
    await repo.replaceCompetencies(tenantId, program.id, [{ name: 'B', courseIds: [c1] }]);

    const detail = await repo.findDetail(tenantId, program.id);
    expect(detail?.competencies).toHaveLength(1);
    expect(detail?.competencies[0]?.name).toBe('B');
    expect(await db.programCompetencyCourse.count({ where: { tenantId } })).toBe(1);
  });

  it('enrollment create is idempotent under contention (one row, winner returned)', async () => {
    const tenantId = randomUUID();
    const programId = randomUUID();
    const learnerId = randomUUID();
    await db.program.create({
      data: {
        id: programId,
        tenantId,
        ownerId: randomUUID(),
        title: 'T',
        lifecycleState: 'published',
      },
    });
    const a = await enrollmentRepo.create({
      id: randomUUID(),
      tenantId,
      programId,
      learnerId,
      enrolledAt: new Date(),
    });
    const b = await enrollmentRepo.create({
      id: randomUUID(),
      tenantId,
      programId,
      learnerId,
      enrolledAt: new Date(),
    });
    expect(a.id).toBe(b.id); // same winning row
    expect(await db.programEnrollment.count({ where: { tenantId, programId, learnerId } })).toBe(1);
  });

  it('credential create emits ProgramCompleted on first insert only; findBySerial resolves unscoped', async () => {
    const tenantId = randomUUID();
    const programId = randomUUID();
    const learnerId = randomUUID();
    await db.program.create({
      data: {
        id: programId,
        tenantId,
        ownerId: randomUUID(),
        title: 'T',
        lifecycleState: 'published',
      },
    });
    const serial = randomUUID().replace(/-/g, '');
    const first = await credentialRepo.create({
      id: randomUUID(),
      tenantId,
      programId,
      learnerId,
      serial,
      issuedAt: new Date(),
    });
    expect(first.created).toBe(true);
    const second = await credentialRepo.create({
      id: randomUUID(),
      tenantId,
      programId,
      learnerId,
      serial: randomUUID().replace(/-/g, ''),
      issuedAt: new Date(),
    });
    expect(second.created).toBe(false);
    expect(second.credential.serial).toBe(serial); // winner returned

    expect(await db.outboxEvent.count({ where: { tenantId, eventType: 'ProgramCompleted' } })).toBe(
      1,
    );
    const found = await credentialRepo.findBySerial(serial);
    expect(found?.programId).toBe(programId);
  });

  it('TENANT-ISOLATION: findDetail for another tenant returns null', async () => {
    const tenantId = randomUUID();
    const program = makeProgram(tenantId);
    await repo.create(program);
    expect(await repo.findDetail(randomUUID(), program.id)).toBeNull();
    expect(await repo.findById(randomUUID(), program.id)).toBeNull();
  });

  it('adapters: CourseLookupAdapter reports a published same-tenant course eligible; completion reflects the latch', async () => {
    const tenantId = randomUUID();
    const learnerId = randomUUID();
    const courseId = randomUUID();
    await db.course.create({
      data: {
        id: courseId,
        tenantId,
        ownerId: randomUUID(),
        slug: 's',
        title: 'C',
        lifecycleState: 'published',
      },
    });
    const lookup = new CourseLookupAdapter();
    expect(await lookup.isPublishedInTenant(tenantId, courseId)).toBe(true);
    expect(await lookup.isPublishedInTenant(randomUUID(), courseId)).toBe(false); // foreign tenant

    await db.courseCompletion.create({
      data: { id: randomUUID(), tenantId, learnerId, courseId, completedAt: new Date() },
    });
    const completion = new CourseCompletionAdapter();
    expect([...(await completion.completedCourseIds(tenantId, learnerId))]).toEqual([courseId]);
  });
});
