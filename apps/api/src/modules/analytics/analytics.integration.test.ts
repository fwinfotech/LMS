import { randomUUID } from 'node:crypto';

import { createTestClient, hasTestDb, resetDatabase } from '@repo/database/testing';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import { PolicyService, type Principal } from '../auth/application/policy.service';
import { AnalyticsService } from './analytics.module';

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;

const svc = new AnalyticsService(new PolicyService());

describe.skipIf(!hasTestDb)('AnalyticsService (027)', () => {
  const db = createTestClient();
  const tenantId = randomUUID();
  const instA = randomUUID();
  const instB = randomUUID();
  const learner1 = randomUUID();
  const learner2 = randomUUID();
  const admin: Principal = { accountId: randomUUID(), tenantId, role: 'org_admin' };

  beforeEach(async () => {
    await resetDatabase(db);
    const courseA = await db.course.create({
      data: { tenantId, ownerId: instA, slug: 'a', title: 'Course A', lifecycleState: 'published' },
    });
    const courseB = await db.course.create({
      data: { tenantId, ownerId: instB, slug: 'b', title: 'Course B', lifecycleState: 'published' },
    });
    const secA = await db.curriculumSection.create({
      data: { tenantId, courseId: courseA.id, position: 1, title: 'S' },
    });
    const lessonA = await db.lesson.create({
      data: { tenantId, courseId: courseA.id, sectionId: secA.id, position: 1, title: 'L' },
    });
    await db.enrollment.createMany({
      data: [
        { tenantId, courseId: courseA.id, learnerId: learner1 },
        { tenantId, courseId: courseA.id, learnerId: learner2 },
        { tenantId, courseId: courseB.id, learnerId: learner1 },
      ],
    });
    // learner1 completes the only lesson of course A → A: 1/2, B: 0/1
    await db.lessonCompletion.create({
      data: { tenantId, learnerId: learner1, courseId: courseA.id, lessonId: lessonA.id },
    });
    await db.account.createMany({
      data: [
        { tenantId, email: 'i1@x.io', passwordHash: 'h', role: 'instructor' },
        { tenantId, email: 'l1@x.io', passwordHash: 'h', role: 'learner' },
        { tenantId, email: 'l2@x.io', passwordHash: 'h', role: 'learner' },
      ],
    });
  });
  afterAll(async () => {
    await db.$disconnect();
  });

  it('completionSummary computes per-course enrolled/completed/rate for an admin', async () => {
    const rows = await svc.completionSummary(admin);
    const a = rows.find((r) => r.title === 'Course A')!;
    const b = rows.find((r) => r.title === 'Course B')!;
    expect(a).toMatchObject({ enrolled: 2, completed: 1, completionRate: 50 });
    expect(b).toMatchObject({ enrolled: 1, completed: 0, completionRate: 0 });
  });

  it('roleDistribution counts accounts by role', async () => {
    expect(await svc.roleDistribution(admin)).toEqual({ instructor: 1, learner: 2 });
  });

  it('enrollmentTrends returns a per-day series for the org', async () => {
    const trend = await svc.enrollmentTrends(admin, 30);
    const total = trend.reduce((n, p) => n + p.enrollments, 0);
    expect(total).toBe(3);
  });

  it('completionCsv renders the summary as CSV with a header', async () => {
    const csv = await svc.completionCsv(admin);
    expect(csv.split('\n')[0]).toBe('courseId,title,enrolled,completed,completionRate');
    expect(csv).toContain('Course A');
  });

  it('platformHealth exposes async operational signals to super-admin', async () => {
    const health = await svc.platformHealth({
      accountId: randomUUID(),
      tenantId,
      role: 'super_admin',
    });
    expect(health).toHaveProperty('outbox_pending');
    expect(health).toHaveProperty('messages_processed');
  });
});
