import { ForbiddenError, NotFoundError } from '@repo/shared-kernel';
import { describe, expect, it } from 'vitest';

import { LessonNotDownloadableError, OfflineIndexForbiddenError } from './errors';
import type { DownloadIndexView } from './offline-index';

describe('offline-index domain (050)', () => {
  it('OfflineIndexForbiddenError is a ForbiddenError (403)', () => {
    const e = new OfflineIndexForbiddenError();
    expect(e).toBeInstanceOf(ForbiddenError);
    expect(e.message).toContain('enrolled');
  });

  it('LessonNotDownloadableError is a NotFoundError (404)', () => {
    const e = new LessonNotDownloadableError();
    expect(e).toBeInstanceOf(NotFoundError);
    expect(e.message).toContain('offline');
  });

  it('DownloadIndexView carries lessonId/courseId and an items array', () => {
    const view: DownloadIndexView = {
      lessonId: 'l1',
      courseId: 'c1',
      items: [
        {
          itemId: 'block-2',
          assetId: 'asset-2',
          kind: 'video',
          url: 'https://cdn.local/x',
          expiresAt: '2026-06-20T10:15:00.000Z',
          sizeBytes: 42,
        },
      ],
    };
    expect(view.items[0]?.itemId).toBe('block-2');
    expect(view.items[0]?.sizeBytes).toBe(42);
  });
});
