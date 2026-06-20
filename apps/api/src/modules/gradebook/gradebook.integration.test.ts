import { randomUUID } from 'node:crypto';

import { createTestClient, hasTestDb, resetDatabase } from '@repo/database/testing';
import type { AuditRecord, AuditRecordPort, Clock } from '@repo/shared-kernel';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import { PolicyService, type Principal } from '../auth/application/policy.service';
import { GradebookService } from './application/gradebook.service';
import { PrismaGradebookReadRepository } from './infrastructure/gradebook-read.repository';

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;

const NOW = new Date('2026-06-20T12:00:00.000Z');
const clock: Clock = { now: () => NOW };

describe.skipIf(!hasTestDb)('GradebookService (046) — DB-backed reads', () => {
  const db = createTestClient();
  const reads = new PrismaGradebookReadRepository();
  const recorded: AuditRecord[] = [];
  const audit: AuditRecordPort = {
    record: async (r) => {
      recorded.push(r);
    },
  };
  const svc = new GradebookService(reads, audit, clock, new PolicyService(), 14);

  const tenantId = randomUUID();
  const otherTenantId = randomUUID();
  const instA = randomUUID(); // owns course A
  const instB = randomUUID(); // owns course B
  const learner1 = randomUUID();
  const learner2 = randomUUID();
  const learner3 = randomUUID(); // withdrawn

  const ownerA: Principal = { accountId: instA, tenantId, role: 'instructor' };

  let courseAId = '';
  let quiz1Id = '';
  let quiz2Id = '';

  const seedLearnerIdentity = async (id: string, name: string, email: string) => {
    const acc = await db.account.create({
      data: { id, tenantId, email, passwordHash: 'h', role: 'learner' },
    });
    await db.userProfile.create({
      data: { tenantId, accountId: acc.id, displayName: name },
    });
  };

  beforeEach(async () => {
    await resetDatabase(db);
    recorded.length = 0;

    const courseA = await db.course.create({
      data: { tenantId, ownerId: instA, slug: 'a', title: 'Course A', lifecycleState: 'published' },
    });
    courseAId = courseA.id;
    await db.course.create({
      data: { tenantId, ownerId: instB, slug: 'b', title: 'Course B', lifecycleState: 'published' },
    });
    // a same-id-shaped course in another tenant to prove isolation
    await db.course.create({
      data: {
        tenantId: otherTenantId,
        ownerId: randomUUID(),
        slug: 'a',
        title: 'Foreign A',
        lifecycleState: 'published',
      },
    });

    const sec = await db.curriculumSection.create({
      data: { tenantId, courseId: courseAId, position: 1, title: 'S' },
    });
    // two published countable lessons + one unpublished (should not count)
    const l1 = await db.lesson.create({
      data: {
        tenantId,
        courseId: courseAId,
        sectionId: sec.id,
        position: 1,
        title: 'L1',
        published: true,
      },
    });
    const l2 = await db.lesson.create({
      data: {
        tenantId,
        courseId: courseAId,
        sectionId: sec.id,
        position: 2,
        title: 'L2',
        published: true,
      },
    });
    await db.lesson.create({
      data: {
        tenantId,
        courseId: courseAId,
        sectionId: sec.id,
        position: 3,
        title: 'L3-draft',
        published: false,
      },
    });

    await seedLearnerIdentity(learner1, 'Asha Rao', 'asha@example.org');
    await seedLearnerIdentity(learner2, 'Bharat Kumar', 'bharat@example.org');
    await seedLearnerIdentity(learner3, 'Withdrawn Wendy', 'wendy@example.org');

    await db.enrollment.createMany({
      data: [
        { tenantId, courseId: courseAId, learnerId: learner1, status: 'active' },
        { tenantId, courseId: courseAId, learnerId: learner2, status: 'active' },
        { tenantId, courseId: courseAId, learnerId: learner3, status: 'withdrawn' },
      ],
    });

    // learner1 completes L1 (1/2 = 50%); learner2 completes both (2/2 = 100% → latch)
    await db.lessonCompletion.createMany({
      data: [
        { tenantId, learnerId: learner1, courseId: courseAId, lessonId: l1.id, completedAt: NOW },
        { tenantId, learnerId: learner2, courseId: courseAId, lessonId: l1.id, completedAt: NOW },
        { tenantId, learnerId: learner2, courseId: courseAId, lessonId: l2.id, completedAt: NOW },
      ],
    });
    await db.courseCompletion.create({
      data: { tenantId, learnerId: learner2, courseId: courseAId, completedAt: NOW },
    });

    // two published assessments; one unpublished (should not be a column)
    const q1 = await db.assessment.create({
      data: { tenantId, courseId: courseAId, title: 'Quiz 1', published: true },
    });
    quiz1Id = q1.id;
    const q2 = await db.assessment.create({
      data: { tenantId, courseId: courseAId, title: 'Quiz 2', published: true },
    });
    quiz2Id = q2.id;
    await db.assessment.create({
      data: { tenantId, courseId: courseAId, title: 'Hidden', published: false },
    });
    // Quiz1 max = 10 (two 5-pt questions); Quiz2 max = 20 (one 20-pt question)
    await db.question.createMany({
      data: [
        { tenantId, assessmentId: q1.id, position: 1, type: 'true_false', prompt: 'q', points: 5 },
        { tenantId, assessmentId: q1.id, position: 2, type: 'true_false', prompt: 'q', points: 5 },
        { tenantId, assessmentId: q2.id, position: 1, type: 'short_text', prompt: 'q', points: 20 },
      ],
    });

    // learner1: Quiz1 graded 8/10; Quiz2 submitted (awaiting). learner2: Quiz1 not attempted.
    await db.submission.create({
      data: {
        tenantId,
        assessmentId: q1.id,
        courseId: courseAId,
        learnerId: learner1,
        attemptNumber: 1,
        status: 'graded',
        score: 8,
        maxScore: 10,
        gradedAt: NOW,
      },
    });
    await db.submission.create({
      data: {
        tenantId,
        assessmentId: q2.id,
        courseId: courseAId,
        learnerId: learner1,
        attemptNumber: 1,
        status: 'submitted',
      },
    });
  });

  afterAll(async () => {
    await db.$disconnect();
  });

  // ── Part 1: roster + grid ──────────────────────────────────────────────────
  it('roster lists active learners with identity, status, progress, completion', async () => {
    const entries = await svc.roster(ownerA, courseAId, { includeWithdrawn: false });
    expect(entries).toHaveLength(2); // withdrawn excluded by default
    const asha = entries.find((e) => e.learnerId === learner1)!;
    expect(asha).toMatchObject({
      name: 'Asha Rao',
      email: 'asha@example.org',
      status: 'active',
      progressPercentage: 50,
      completed: false,
    });
    const bharat = entries.find((e) => e.learnerId === learner2)!;
    expect(bharat).toMatchObject({ progressPercentage: 100, completed: true });
  });

  it('roster includes withdrawn learners only when requested, marked withdrawn', async () => {
    const entries = await svc.roster(ownerA, courseAId, { includeWithdrawn: true });
    expect(entries).toHaveLength(3);
    expect(entries.find((e) => e.learnerId === learner3)!.status).toBe('withdrawn');
  });

  it('grid is one row per active learner × published assessment with correct cells', async () => {
    const grid = await svc.grid(ownerA, courseAId, { includeWithdrawn: false });
    expect(grid.assessments).toHaveLength(2); // only published
    const cols = grid.assessments.map((a) => `${a.title}:${a.maxPoints}`).sort();
    expect(cols).toEqual(['Quiz 1:10', 'Quiz 2:20']);
    expect(grid.rows).toHaveLength(2);

    const ashaRow = grid.rows.find((r) => r.learnerId === learner1)!;
    const ashaQ1 = ashaRow.cells.find((c) => c.assessmentId === quiz1Id)!;
    const ashaQ2 = ashaRow.cells.find((c) => c.assessmentId === quiz2Id)!;
    expect(ashaQ1).toMatchObject({ status: 'graded', score: 8, maxScore: 10 });
    expect(ashaQ2).toMatchObject({ status: 'submitted', score: null, maxScore: null });
    // overall: only graded Quiz1 counts → 8/10 = 80%, provisional (Quiz2 ungraded)
    expect(ashaRow.overall).toMatchObject({
      earned: 8,
      outOf: 10,
      percentage: 80,
      provisional: true,
    });

    const bharatRow = grid.rows.find((r) => r.learnerId === learner2)!;
    expect(bharatRow.cells.every((c) => c.status === 'not_attempted')).toBe(true);
    expect(bharatRow.overall).toMatchObject({ earned: 0, outOf: 0, provisional: true });
  });

  // ── Part 2: cohort + drill-down ────────────────────────────────────────────
  it('cohort summarizes active enrollments: completed/average/distribution/notStarted', async () => {
    const cohort = await svc.cohort(ownerA, courseAId);
    expect(cohort.enrolled).toBe(2); // active only (withdrawn excluded)
    expect(cohort.completed).toBe(1); // learner2 (matches the single completion signal, SC-007)
    // learner1 50%, learner2 100% → average 75
    expect(cohort.averageProgress).toBe(75);
    expect(cohort.distribution['26-50']).toBe(1);
    expect(cohort.distribution['100']).toBe(1);
    expect(cohort.notStarted).toBe(0);
  });

  it('cohort counts not-started + stalled against the inactivity window', async () => {
    // a not-started learner with no activity → counts notStarted and (no completion) stalled
    const learner4 = randomUUID();
    await seedLearnerIdentity(learner4, 'Idle Ivan', 'ivan@example.org');
    await db.enrollment.create({
      data: { tenantId, courseId: courseAId, learnerId: learner4, status: 'active' },
    });
    const cohort = await svc.cohort(ownerA, courseAId);
    expect(cohort.notStarted).toBe(1);
    // learner1 last activity = NOW (test clock) which is in the past relative to wall-clock by far less
    // than 14 days, so not stalled; learner4 has never been active → stalled.
    expect(cohort.stalled).toBe(1);
  });

  it('drill-down returns one learner: progress, completed lessons, per-assessment cells', async () => {
    const dd = await svc.learnerDrilldown(ownerA, courseAId, learner1);
    expect(dd).toMatchObject({
      name: 'Asha Rao',
      email: 'asha@example.org',
      progressPercentage: 50,
      completedLessons: 1,
      totalLessons: 2,
      completed: false,
    });
    expect(dd.completedLessonIds).toHaveLength(1);
    expect(dd.assessments).toHaveLength(2);
    expect(dd.overall).toMatchObject({ earned: 8, outOf: 10, percentage: 80, provisional: true });
  });

  // ── Part 3: export ─────────────────────────────────────────────────────────
  it('export CSV rows match the grid and write one audit record (FR-009/FR-015)', async () => {
    const csv = await svc.exportCsv(ownerA, courseAId, { includeWithdrawn: false });
    const lines = csv.split('\n');
    expect(lines[0]).toContain('learnerId,name,email,status,progressPercentage');
    expect(lines[0]).toContain('overallEarned,overallOutOf,overallPercentage,provisional');
    expect(lines).toHaveLength(3); // header + 2 active learners (withdrawn excluded)
    expect(csv).toContain('Asha Rao');
    expect(csv).not.toContain('Withdrawn Wendy');

    expect(recorded).toHaveLength(1);
    expect(recorded[0]).toMatchObject({
      action: 'gradebook.exported',
      actorId: instA,
      tenantId,
      resourceId: courseAId,
    });
  });

  // ── Tenant isolation + ownership ───────────────────────────────────────────
  it('TENANT-ISOLATION: a foreign-tenant admin cannot read course A (403)', async () => {
    const foreignAdmin: Principal = {
      accountId: randomUUID(),
      tenantId: otherTenantId,
      role: 'org_admin',
    };
    await expect(
      svc.roster(foreignAdmin, courseAId, { includeWithdrawn: false }),
    ).rejects.toThrow();
  });
});
