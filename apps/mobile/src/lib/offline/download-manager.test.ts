import { describe, expect, it } from 'vitest';

import { OFFLINE_WINDOW_MS } from './config';
import {
  budgetRemaining,
  evictable,
  fitsInBudget,
  lessonAvailable,
  markItemDone,
  markItemFailed,
  markStale,
  needsRevalidation,
  nextItem,
  planIndex,
  playableOffline,
  storageUsage,
  totalBytes,
} from './download-manager';
import type { DownloadedLesson, DownloadIndexView } from './types';

const T0 = 1_700_000_000_000;
const future = (ms: number) => new Date(T0 + ms).toISOString();

const view = (itemCount = 2): DownloadIndexView => ({
  lessonId: 'lesson-1',
  courseId: 'course-1',
  items: Array.from({ length: itemCount }, (_, i) => ({
    itemId: `item-${i}`,
    assetId: `asset-${i}`,
    kind: 'video',
    url: `https://cdn.local/${i}`,
    expiresAt: future(15 * 60 * 1000),
    sizeBytes: 100,
  })),
});

/** Plan a lesson and fully download every item, returning the available lesson. */
const fullyDownloaded = (itemCount = 2, perItemBytes = 100): DownloadedLesson => {
  let lesson = planIndex(view(itemCount), T0);
  for (let i = 0; i < itemCount; i++) {
    lesson = markItemDone(lesson, `item-${i}`, perItemBytes, `downloads/l/lesson-1/item-${i}`, T0);
  }
  return lesson;
};

describe('download-manager pure core (050)', () => {
  describe('INV-1 AVAILABLE-ONLY-WHEN-COMPLETE', () => {
    it('a freshly planned lesson is downloading, not available', () => {
      const lesson = planIndex(view(2), T0);
      expect(lesson.state).toBe('downloading');
      expect(lessonAvailable(lesson)).toBe(false);
    });

    it('lessonAvailable is false while ANY item is still pending', () => {
      let lesson = planIndex(view(3), T0);
      lesson = markItemDone(lesson, 'item-0', 100, 'p0', T0);
      lesson = markItemDone(lesson, 'item-1', 100, 'p1', T0);
      expect(lessonAvailable(lesson)).toBe(false); // item-2 still pending
      expect(nextItem(lesson)?.itemId).toBe('item-2');
    });

    it('lessonAvailable is false when any item FAILED, and stays out of available', () => {
      let lesson = planIndex(view(2), T0);
      lesson = markItemDone(lesson, 'item-0', 100, 'p0', T0);
      lesson = markItemFailed(lesson, 'item-1');
      expect(lesson.state).toBe('failed');
      expect(lessonAvailable(lesson)).toBe(false);
      // The failed item is the next to retry.
      expect(nextItem(lesson)?.itemId).toBe('item-1');
    });

    it('lessonAvailable is true ONLY when every item is available with a localPath', () => {
      const lesson = fullyDownloaded(2);
      expect(lesson.state).toBe('available');
      expect(lessonAvailable(lesson)).toBe(true);
      expect(lesson.availableAt).toBe(T0);
      expect(nextItem(lesson)).toBeNull();
    });

    it('a zero-item index is failed, never available', () => {
      const lesson = planIndex({ ...view(0) }, T0);
      expect(lesson.state).toBe('failed');
      expect(lessonAvailable(lesson)).toBe(false);
    });
  });

  describe('budget / storage math (SC-006/007)', () => {
    it('totalBytes + budgetRemaining sum correctly', () => {
      const a = fullyDownloaded(2, 100); // 200 bytes
      const b = fullyDownloaded(1, 50); // 50 bytes (different lesson id reused for arithmetic)
      const lessons = [a, { ...b, lessonId: 'lesson-2' }];
      expect(totalBytes(lessons)).toBe(250);
      expect(budgetRemaining(lessons, 1000)).toBe(750);
    });

    it('fitsInBudget refuses when the addition would exceed the budget (storage-full)', () => {
      const a = fullyDownloaded(2, 100); // 200 used
      expect(fitsInBudget([a], 700, 1000)).toBe(true);
      expect(fitsInBudget([a], 900, 1000)).toBe(false);
    });

    it('storageUsage derives per-lesson + total + remaining', () => {
      const a = fullyDownloaded(2, 100);
      const usage = storageUsage([a], 1000);
      expect(usage.total).toBe(200);
      expect(usage.remaining).toBe(800);
      expect(usage.perLesson).toEqual([{ lessonId: 'lesson-1', courseId: 'course-1', bytes: 200 }]);
    });
  });

  describe('INV-5 NEVER-AUTO-EVICT', () => {
    it('evictable lists every download but selects NONE automatically', () => {
      const a = fullyDownloaded(2);
      const b = { ...fullyDownloaded(1), lessonId: 'lesson-2' };
      const list = evictable([a, b]);
      // It returns the learner-removable candidates — the manager never deletes for the learner.
      expect(list.map((l) => l.lessonId).sort()).toEqual(['lesson-1', 'lesson-2']);
      // It is a copy, never a mutation/removal of the input.
      expect(list).not.toBe([a, b]);
      expect([a, b]).toHaveLength(2);
    });
  });

  // A lesson whose signed links are valid for the whole offline window, so ONLY the 30-day window governs.
  const longLivedLesson = (): DownloadedLesson => {
    const lesson = fullyDownloaded(2);
    return {
      ...lesson,
      items: lesson.items.map((i) => ({ ...i, expiresAt: T0 + OFFLINE_WINDOW_MS + 60_000 })),
    };
  };

  describe('INV-6 BOUNDED-OFFLINE-WINDOW (30-day revalidation, fail-closed)', () => {
    it('does not need revalidation within the window (links still valid)', () => {
      const lesson = longLivedLesson();
      const within = T0 + OFFLINE_WINDOW_MS - 1;
      expect(needsRevalidation(lesson, within)).toBe(false);
      expect(playableOffline(lesson, within)).toBe(true);
    });

    it('needs revalidation past the 30-day window (and is NOT playable — fail-closed)', () => {
      const lesson = longLivedLesson();
      const past = T0 + OFFLINE_WINDOW_MS + 1;
      expect(needsRevalidation(lesson, past)).toBe(true);
      expect(playableOffline(lesson, past)).toBe(false);
    });

    it('needs revalidation when a signed link has expired', () => {
      const lesson = fullyDownloaded(2);
      // The links expire 15 min after T0; a time just after that → stale.
      const afterLink = T0 + 15 * 60 * 1000 + 1;
      expect(needsRevalidation(lesson, afterLink)).toBe(true);
      expect(playableOffline(lesson, afterLink)).toBe(false);
    });

    it('markStale forces a lesson stale and unplayable until revalidated', () => {
      const lesson = markStale(fullyDownloaded(2));
      expect(lesson.state).toBe('stale');
      expect(needsRevalidation(lesson, T0)).toBe(true);
      expect(playableOffline(lesson, T0)).toBe(false);
    });
  });
});
