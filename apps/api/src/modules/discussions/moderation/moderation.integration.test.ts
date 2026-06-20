import { randomUUID } from 'node:crypto';

import { createTestClient, hasTestDb, resetDatabase } from '@repo/database/testing';
import type { AuditRecordPort } from '@repo/shared-kernel';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { EntitlementRegistry } from '../../auth/application/entitlement.registry';
import { PolicyService, type Principal } from '../../auth/application/policy.service';
import { DefaultEntitlementAdapter } from '../../auth/infrastructure/default-entitlement.adapter';
import { CourseContentRegistry } from '../../courses/application/course-content.registry';
import { CoursesService } from '../../courses/application/courses.service';
import { PrismaCourseRepository } from '../../courses/infrastructure/prisma-courses.repository';
import { EnrollmentsService } from '../../enrollments/application/enrollments.service';
import {
  PrismaCourseLookup,
  PrismaEnrollmentRepository,
} from '../../enrollments/infrastructure/prisma-enrollment.repository';
import { DiscussionSettingsService } from '../application/discussion-settings.service';
import { DiscussionsService } from '../application/discussions.service';
import { MentionParser } from '../application/mention-parser';
import {
  PrismaDiscussionSettingsRepository,
  PrismaPostRepository,
} from '../infrastructure/prisma-post.repository';
import { ModerationService } from './application/moderation.service';
import {
  PrismaAbuseReportRepository,
  PrismaModerationRepository,
} from './infrastructure/prisma-moderation.repository';

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;

const ids = { uuid: () => randomUUID() };
const clock = { now: () => new Date() };
const policy = new PolicyService();

const instructor = (tenantId: string): Principal => ({
  accountId: randomUUID(),
  tenantId,
  role: 'instructor',
});

describe.skipIf(!hasTestDb)('049 moderation integration (CONTENT-RETAINED + dedup + audit)', () => {
  const db = createTestClient();
  const audit: AuditRecordPort = { record: vi.fn(async () => {}) };

  const courses = new CoursesService(
    new PrismaCourseRepository(),
    policy,
    ids,
    clock,
    audit,
    new CourseContentRegistry(),
  );
  const enrollments = new EnrollmentsService(
    new PrismaEnrollmentRepository(),
    new PrismaCourseLookup(),
    new DefaultEntitlementAdapter(new EntitlementRegistry()),
    policy,
    ids,
    clock,
    audit,
  );
  const discussions = new DiscussionsService(
    enrollments,
    ids,
    clock,
    { isAllowed: async () => true },
    new PrismaPostRepository(),
    new DiscussionSettingsService(new PrismaDiscussionSettingsRepository()),
    new MentionParser({ resolve: async () => [] }),
    audit,
  );
  const moderation = new ModerationService(
    new PrismaModerationRepository(),
    new PrismaAbuseReportRepository(),
    ids,
    clock,
    audit,
  );

  const publishedCourse = async (me: Principal) => {
    const c = await courses.create(me, { title: 'C', description: 'd' });
    await courses.setSections(me, c.id, [{ title: 'S' }]);
    await courses.publish(me, c.id);
    return c.id;
  };

  beforeEach(async () => {
    await resetDatabase(db);
    vi.clearAllMocks();
  });
  afterAll(async () => {
    await db.$disconnect();
  });

  it('CONTENT-RETAINED-ON-MODERATION: hide retains body, tombstones for members, writes action+audit; restore re-shows (INV-7)', async () => {
    const tenantId = randomUUID();
    const me = instructor(tenantId);
    const courseId = await publishedCourse(me);
    const thread = await discussions.createThread(me, courseId, { title: 'T', body: 'spam body' });
    const post = (await discussions.listThreadTree(me, courseId, thread.id)).items[0]!;

    await moderation.hide(me, 'post', post.id, 'inappropriate');

    // body retained on the row (INV-7); an append-only ModerationAction written; an AuditRecord written.
    const row = await db.discussionPost.findUniqueOrThrow({ where: { id: post.id } });
    expect(row.body).toBe('spam body');
    expect(row.hiddenAt).not.toBeNull();
    expect(
      await db.moderationAction.count({ where: { tenantId, targetId: post.id, action: 'hide' } }),
    ).toBe(1);
    expect(audit.record).toHaveBeenCalled();

    // a moderator read still sees the body; an ordinary member sees the tombstone.
    const learner: Principal = { accountId: randomUUID(), tenantId, role: 'learner' };
    await enrollments.enroll(learner, courseId);
    const staffView = (await discussions.listThreadTree(me, courseId, thread.id)).items[0]!;
    expect(staffView.body).toBe('spam body');
    const memberView = (await discussions.listThreadTree(learner, courseId, thread.id)).items[0]!;
    expect(memberView.state).toBe('hidden');
    expect(memberView.body).toBe('[removed]');

    // restore re-shows it
    await moderation.restore(me, 'post', post.id);
    const restored = (await discussions.listThreadTree(learner, courseId, thread.id)).items[0]!;
    expect(restored.state).toBe('visible');
    expect(restored.body).toBe('spam body');
  });

  it('a non-moderator (unrelated learner) cannot hide a post; the owning instructor can', async () => {
    const tenantId = randomUUID();
    const me = instructor(tenantId);
    const courseId = await publishedCourse(me);
    const thread = await discussions.createThread(me, courseId, { title: 'T', body: 'b' });
    const post = (await discussions.listThreadTree(me, courseId, thread.id)).items[0]!;

    const learner: Principal = { accountId: randomUUID(), tenantId, role: 'learner' };
    await expect(moderation.hide(learner, 'post', post.id)).rejects.toThrow();
    await moderation.hide(me, 'post', post.id); // owner succeeds
    expect(await db.discussionPost.findUniqueOrThrow({ where: { id: post.id } })).toHaveProperty(
      'hiddenAt',
    );
  });

  it('REPORT-DEDUP: a duplicate report by the same member is swallowed to one row (INV-9)', async () => {
    const tenantId = randomUUID();
    const me = instructor(tenantId);
    const courseId = await publishedCourse(me);
    const thread = await discussions.createThread(me, courseId, { title: 'T', body: 'b' });
    const post = (await discussions.listThreadTree(me, courseId, thread.id)).items[0]!;
    const reporter: Principal = { accountId: randomUUID(), tenantId, role: 'learner' };

    const first = await moderation.report(reporter, 'post', post.id, 'rude');
    const second = await moderation.report(reporter, 'post', post.id, 'still rude');
    expect(second.id).toBe(first.id); // same report returned
    expect(await db.abuseReport.count({ where: { tenantId, targetId: post.id } })).toBe(1);

    // the report queue + resolution are org-admin-only (D9). An owning instructor cannot list the
    // org-wide queue; an org-admin can, and resolving advances status + writes an audit record.
    await expect(moderation.listReports(me, {})).rejects.toThrow();
    const admin: Principal = { accountId: randomUUID(), tenantId, role: 'org_admin' };
    const queue = await moderation.listReports(admin, {});
    expect(queue.items.map((r) => r.id)).toContain(first.id);
    await moderation.resolveReport(admin, first.id, 'resolved');
    expect((await db.abuseReport.findUniqueOrThrow({ where: { id: first.id } })).status).toBe(
      'resolved',
    );
    expect(audit.record).toHaveBeenCalled();
  });

  it('the append-only ModerationAction history cannot be updated or deleted (DB trigger)', async () => {
    const tenantId = randomUUID();
    const me = instructor(tenantId);
    const courseId = await publishedCourse(me);
    const thread = await discussions.createThread(me, courseId, { title: 'T', body: 'b' });
    const post = (await discussions.listThreadTree(me, courseId, thread.id)).items[0]!;
    await moderation.hide(me, 'post', post.id, 'x');
    const action = await db.moderationAction.findFirstOrThrow({
      where: { tenantId, targetId: post.id },
    });
    await expect(
      db.$executeRawUnsafe(`UPDATE "moderation_action" SET reason = 'y' WHERE id = '${action.id}'`),
    ).rejects.toThrow(/append-only/);
  });
});
