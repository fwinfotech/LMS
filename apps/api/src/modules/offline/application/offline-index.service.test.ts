import { ForbiddenError, NotFoundError } from '@repo/shared-kernel';
import { describe, expect, it } from 'vitest';

import type { Principal } from '../../auth/application/policy.service';
import { LessonNotDownloadableError, OfflineIndexForbiddenError } from '../domain/errors';
import type { DownloadableAsset, OfflineIndexReader } from '../domain/offline-index';
import { OfflineIndexService } from './offline-index.service';

const learner: Principal = { accountId: 'learner-1', tenantId: 'tenant-1', role: 'learner' };

const asset = (over: Partial<DownloadableAsset> = {}): DownloadableAsset => ({
  blockId: 'block-2',
  assetId: 'asset-2',
  kind: 'video',
  sizeBytes: 1000,
  url: 'https://cdn.local/signed',
  expiresAt: '2026-06-20T10:15:00.000Z',
  ...over,
});

const makeReader = (over: Partial<OfflineIndexReader> = {}): OfflineIndexReader => ({
  isPublishedLesson: async () => true,
  deliverableAssets: async () => [asset()],
  ...over,
});

// Minimal stub exposing only isEnrolled (the only method OfflineIndexService consumes).
const makeEnrollments = (enrolled: boolean) =>
  ({ isEnrolled: async () => enrolled }) as unknown as ConstructorParameters<
    typeof OfflineIndexService
  >[1];

describe('OfflineIndexService (050)', () => {
  it('refuses a non-enrolled learner with a 403 ForbiddenError', async () => {
    const svc = new OfflineIndexService(makeReader(), makeEnrollments(false));
    await expect(svc.buildIndex(learner, 'course-1', 'lesson-1')).rejects.toBeInstanceOf(
      OfflineIndexForbiddenError,
    );
    await expect(svc.buildIndex(learner, 'course-1', 'lesson-1')).rejects.toBeInstanceOf(
      ForbiddenError,
    );
  });

  it('refuses an unpublished/foreign lesson with a 404 NotFoundError', async () => {
    const svc = new OfflineIndexService(
      makeReader({ isPublishedLesson: async () => false }),
      makeEnrollments(true),
    );
    await expect(svc.buildIndex(learner, 'course-1', 'lesson-1')).rejects.toBeInstanceOf(
      LessonNotDownloadableError,
    );
    await expect(svc.buildIndex(learner, 'course-1', 'lesson-1')).rejects.toBeInstanceOf(
      NotFoundError,
    );
  });

  it('returns 404 when zero assets are deliverable (all omitted)', async () => {
    const svc = new OfflineIndexService(
      makeReader({ deliverableAssets: async () => [] }),
      makeEnrollments(true),
    );
    await expect(svc.buildIndex(learner, 'course-1', 'lesson-1')).rejects.toBeInstanceOf(
      LessonNotDownloadableError,
    );
  });

  it('returns one index item per deliverable asset, mapping the block id to the item id', async () => {
    const svc = new OfflineIndexService(
      makeReader({
        deliverableAssets: async () => [
          asset({ blockId: 'b1', assetId: 'a1', kind: 'video', sizeBytes: 10 }),
          asset({ blockId: 'b2', assetId: 'a2', kind: 'file', sizeBytes: 20 }),
        ],
      }),
      makeEnrollments(true),
    );
    const view = await svc.buildIndex(learner, 'course-1', 'lesson-1');
    expect(view).toMatchObject({ lessonId: 'lesson-1', courseId: 'course-1' });
    expect(view.items).toHaveLength(2);
    expect(view.items.map((i) => i.itemId)).toEqual(['b1', 'b2']);
    expect(view.items[0]).toMatchObject({ assetId: 'a1', kind: 'video', sizeBytes: 10 });
    expect(view.items[1]).toMatchObject({ assetId: 'a2', kind: 'file', sizeBytes: 20 });
  });

  it('checks enrollment before touching the lesson reader (enrolled-only gate first)', async () => {
    let publishedChecked = false;
    const svc = new OfflineIndexService(
      makeReader({
        isPublishedLesson: async () => {
          publishedChecked = true;
          return true;
        },
      }),
      makeEnrollments(false),
    );
    await expect(svc.buildIndex(learner, 'course-1', 'lesson-1')).rejects.toBeInstanceOf(
      OfflineIndexForbiddenError,
    );
    expect(publishedChecked).toBe(false);
  });
});
