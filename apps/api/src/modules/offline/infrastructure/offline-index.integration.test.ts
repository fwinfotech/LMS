import { randomUUID } from 'node:crypto';

import { createTestClient, hasTestDb, resetDatabase } from '@repo/database/testing';
import type { AuditRecordPort } from '@repo/shared-kernel';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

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
import { LessonsService } from '../../lessons/application/lessons.service';
import { CourseReader } from '../../lessons/infrastructure/course-reader';
import { NoCompletions } from '../../lessons/infrastructure/default-adapters';
import { PrismaLessonRepository } from '../../lessons/infrastructure/prisma-lessons.repository';
import { MediaService } from '../../media/application/media.service';
import {
  CleanMalwareScan,
  LocalObjectStorage,
  MediaAvailabilityAdapter,
  TrustingContentVerifier,
} from '../../media/infrastructure/default-adapters';
import { PrismaMediaAssetRepository } from '../../media/infrastructure/prisma-media.repository';
import { OfflineIndexService } from '../application/offline-index.service';
import { LessonNotDownloadableError, OfflineIndexForbiddenError } from '../domain/errors';
import { PrismaOfflineIndexReader } from './prisma-offline-index.reader';

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;

const ids = { uuid: () => randomUUID() };
const clock = { now: () => new Date() };
const audit: AuditRecordPort = { record: async () => {} };
const policy = new PolicyService();
const storage = new LocalObjectStorage();

const courses = new CoursesService(
  new PrismaCourseRepository(),
  policy,
  ids,
  clock,
  audit,
  new CourseContentRegistry(),
);
const media = new MediaService(
  new PrismaMediaAssetRepository(),
  storage,
  new TrustingContentVerifier(),
  new CleanMalwareScan(),
  policy,
  ids,
  clock,
  audit,
);
const lessons = new LessonsService(
  new PrismaLessonRepository(),
  new MediaAvailabilityAdapter(),
  new NoCompletions(),
  courses,
  new CourseReader(),
  ids,
  clock,
  { isAllowed: async () => true },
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
const offline = new OfflineIndexService(
  new PrismaOfflineIndexReader(storage, audit, clock),
  enrollments,
);

const instructor = (tenantId: string): Principal => ({
  accountId: randomUUID(),
  tenantId,
  role: 'instructor',
});

/** Register + complete a media asset so it is `available` (deliverable). Returns the asset id. */
const availableAsset = async (
  me: Principal,
  filename: string,
  contentType: string,
  size: number,
) => {
  const a = await media.register(me, { filename, contentType, sizeBytes: size });
  await media.complete(me, a.assetId);
  return a.assetId;
};

describe.skipIf(!hasTestDb)('offline-index (integration)', () => {
  const db = createTestClient();

  /**
   * Build a published course with one published lesson carrying: a text block (not downloadable), a video
   * block pointing at an available asset, and a file block whose asset is made NON-deliverable after publish
   * (deleted) — so the offline-index must omit it. (Both assets must be available at publish time, since
   * 012's publish rule rejects an unavailable referenced asset; the file asset is then removed.)
   */
  const setup = async (tenantId: string) => {
    const me = instructor(tenantId);
    const videoAssetId = await availableAsset(me, 'v.mp4', 'video/mp4', 5000);
    const fileAssetId = await availableAsset(me, 'doc.pdf', 'application/pdf', 3000);

    const c = await courses.create(me, { title: 'C', description: 'd' });
    await courses.setSections(me, c.id, [{ title: 'S' }]);
    const sectionId = (await courses.get(me, c.id)).sections[0]!.id;
    const lesson = await lessons.createLesson(me, c.id, sectionId, { title: 'L' });
    await lessons.setBlocks(me, c.id, lesson.id, [
      { kind: 'text', text: 'intro' },
      { kind: 'video', assetKey: videoAssetId },
      { kind: 'file', assetKey: fileAssetId },
    ]);
    await lessons.publishLesson(me, c.id, lesson.id);
    await courses.publish(me, c.id);
    // Make the file asset non-deliverable (deleted) AFTER publish → the index must omit it.
    await media.remove(me, fileAssetId);
    return { courseId: c.id, lessonId: lesson.id, videoAssetId, fileAssetId };
  };

  beforeEach(async () => {
    await resetDatabase(db);
  });
  afterAll(async () => {
    await db.$disconnect();
  });

  it('returns one fresh signed link per deliverable asset and omits non-deliverable ones', async () => {
    const tenantId = randomUUID();
    const { courseId, lessonId, videoAssetId } = await setup(tenantId);
    const learner: Principal = { accountId: randomUUID(), tenantId, role: 'learner' };
    await enrollments.enroll(learner, courseId);

    const view = await offline.buildIndex(learner, courseId, lessonId);
    expect(view).toMatchObject({ courseId, lessonId });
    // The text block has no asset and the now-deleted file asset is omitted → exactly the video remains.
    expect(view.items).toHaveLength(1);
    const item = view.items[0]!;
    expect(item.assetId).toBe(videoAssetId);
    expect(item.kind).toBe('video');
    expect(item.sizeBytes).toBe(5000);
    expect(item.url).toContain('cdn.local'); // 013 signed link
    expect(new Date(item.expiresAt).getTime()).toBeGreaterThan(Date.now());
  });

  it('refuses a non-enrolled learner (403)', async () => {
    const tenantId = randomUUID();
    const { courseId, lessonId } = await setup(tenantId);
    const learner: Principal = { accountId: randomUUID(), tenantId, role: 'learner' };
    await expect(offline.buildIndex(learner, courseId, lessonId)).rejects.toBeInstanceOf(
      OfflineIndexForbiddenError,
    );
  });

  it('returns 404 for an unpublished/foreign lesson id', async () => {
    const tenantId = randomUUID();
    const { courseId } = await setup(tenantId);
    const learner: Principal = { accountId: randomUUID(), tenantId, role: 'learner' };
    await enrollments.enroll(learner, courseId);
    await expect(offline.buildIndex(learner, courseId, randomUUID())).rejects.toBeInstanceOf(
      LessonNotDownloadableError,
    );
  });

  it('TENANT ISOLATION: a learner of another tenant cannot read the index (403 not-enrolled)', async () => {
    const tenantId = randomUUID();
    const { courseId, lessonId } = await setup(tenantId);
    const foreign: Principal = { accountId: randomUUID(), tenantId: randomUUID(), role: 'learner' };
    // Different tenant → not enrolled in that tenant's course → 403, never sees the foreign content.
    await expect(offline.buildIndex(foreign, courseId, lessonId)).rejects.toBeInstanceOf(
      OfflineIndexForbiddenError,
    );

    // Even the reader, queried directly under the foreign tenant, sees no published lesson or assets.
    const reader = new PrismaOfflineIndexReader(storage, audit, clock);
    expect(await reader.isPublishedLesson(foreign.tenantId, courseId, lessonId)).toBe(false);
    expect(
      await reader.deliverableAssets(foreign.tenantId, foreign.accountId, courseId, lessonId),
    ).toEqual([]);
  });
});
