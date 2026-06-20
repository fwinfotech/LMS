/**
 * Pure download-manager core (050, Art. III). No fetch / filesystem / clock coupling — `now` and
 * `freeBytes`/`budget` are supplied by the caller. Every function is total and referentially transparent so
 * the safety properties (available-only-when-complete, budget arithmetic, the 30-day window, never
 * auto-evict) are unit-testable in CI without any native module.
 */
import { OFFLINE_WINDOW_MS, STORAGE_BUDGET_BYTES } from './config';
import type { DownloadedLesson, DownloadIndexView, DownloadItem, StorageUsage } from './types';

/** Build a fresh, not-yet-fetched lesson from a server index view (D2). All items start `pending`. */
export const planIndex = (view: DownloadIndexView, now: number): DownloadedLesson => {
  const items: DownloadItem[] = view.items.map((i) => ({
    itemId: i.itemId,
    assetId: i.assetId,
    kind: i.kind,
    url: i.url,
    expiresAt: Date.parse(i.expiresAt),
    state: 'pending',
    bytes: 0,
    localPath: null,
  }));
  return {
    lessonId: view.lessonId,
    courseId: view.courseId,
    state: items.length === 0 ? 'failed' : 'downloading',
    items,
    bytes: 0,
    availableAt: null,
    validatedAt: now,
  };
};

/** The next item to fetch, or null when none remain pending/failed (all are available or none left). */
export const nextItem = (lesson: DownloadedLesson): DownloadItem | null =>
  lesson.items.find((i) => i.state === 'pending' || i.state === 'failed') ?? null;

const recompute = (lesson: DownloadedLesson, now: number): DownloadedLesson => {
  const bytes = lesson.items.reduce((sum, i) => sum + i.bytes, 0);
  const allAvailable =
    lesson.items.length > 0 && lesson.items.every((i) => i.state === 'available');
  const anyFailed = lesson.items.some((i) => i.state === 'failed');
  const state: DownloadedLesson['state'] = allAvailable
    ? 'available'
    : anyFailed
      ? 'failed'
      : 'downloading';
  return {
    ...lesson,
    bytes,
    state,
    availableAt: allAvailable ? (lesson.availableAt ?? now) : null,
    // First completion is also a successful validation.
    validatedAt: allAvailable && lesson.availableAt === null ? now : lesson.validatedAt,
  };
};

/** Mark an item fetched. The lesson becomes `available` only when EVERY item is `available` (INV-1). */
export const markItemDone = (
  lesson: DownloadedLesson,
  itemId: string,
  bytes: number,
  localPath: string,
  now: number,
): DownloadedLesson => {
  const items = lesson.items.map((i) =>
    i.itemId === itemId ? { ...i, state: 'available' as const, bytes, localPath } : i,
  );
  return recompute({ ...lesson, items }, now);
};

/** Mark an item failed. A lesson with any failed item is never `available` (INV-1). */
export const markItemFailed = (lesson: DownloadedLesson, itemId: string): DownloadedLesson => {
  const items = lesson.items.map((i) =>
    i.itemId === itemId ? { ...i, state: 'failed' as const } : i,
  );
  return recompute({ ...lesson, items }, lesson.validatedAt);
};

/** True only when the lesson is fully downloaded and currently `available` (playable offline, INV-1). */
export const lessonAvailable = (lesson: DownloadedLesson): boolean =>
  lesson.state === 'available' &&
  lesson.items.length > 0 &&
  lesson.items.every((i) => i.state === 'available' && i.localPath !== null);

/** Sum of the on-device bytes of all downloads. */
export const totalBytes = (lessons: readonly DownloadedLesson[]): number =>
  lessons.reduce((sum, l) => sum + l.bytes, 0);

/** Remaining budget = budget − total used. Never negative-clamped (a caller may want the overshoot). */
export const budgetRemaining = (
  lessons: readonly DownloadedLesson[],
  budget = STORAGE_BUDGET_BYTES,
): number => budget - totalBytes(lessons);

/**
 * Can `additionalBytes` more be downloaded within the budget? Used to refuse a download/continue when the
 * device budget is exhausted (FR-006, SC-007). The learner is then prompted to free space.
 */
export const fitsInBudget = (
  lessons: readonly DownloadedLesson[],
  additionalBytes: number,
  budget = STORAGE_BUDGET_BYTES,
): boolean => budgetRemaining(lessons, budget) >= additionalBytes;

/**
 * The set of downloads a learner MAY remove to reclaim space (FR-006/Q1). NEVER selects automatically — it
 * simply lists every learner-removable download; the manager never auto-deletes to make room (INV-5).
 */
export const evictable = (lessons: readonly DownloadedLesson[]): DownloadedLesson[] => [...lessons];

/** Derive the storage view for the Offline/Downloads screen. */
export const storageUsage = (
  lessons: readonly DownloadedLesson[],
  budget = STORAGE_BUDGET_BYTES,
): StorageUsage => ({
  total: totalBytes(lessons),
  budget,
  remaining: budgetRemaining(lessons, budget),
  perLesson: lessons.map((l) => ({ lessonId: l.lessonId, courseId: l.courseId, bytes: l.bytes })),
});

/** Force a lesson into `stale` — it can no longer be played until revalidated under a fresh link (INV-6). */
export const markStale = (lesson: DownloadedLesson): DownloadedLesson => ({
  ...lesson,
  state: 'stale',
});

/**
 * A download needs revalidation when either (a) it has been more than the offline window since its last
 * successful validation, or (b) any of its signed links has expired (INV-6, FR-014). An access-controlled
 * download past this point is fail-closed: not playable until a fresh index is fetched.
 */
export const needsRevalidation = (
  lesson: DownloadedLesson,
  now: number,
  windowMs = OFFLINE_WINDOW_MS,
): boolean => {
  if (lesson.state === 'stale') return true;
  if (now - lesson.validatedAt > windowMs) return true;
  return lesson.items.some((i) => i.expiresAt <= now);
};

/**
 * Whether a lesson may be PLAYED offline right now: it must be fully available AND not require
 * revalidation (a stale or window-lapsed paid download is fail-closed, INV-1/INV-6).
 */
export const playableOffline = (
  lesson: DownloadedLesson,
  now: number,
  windowMs = OFFLINE_WINDOW_MS,
): boolean => lessonAvailable(lesson) && !needsRevalidation(lesson, now, windowMs);

/** Mark a lesson freshly validated (after a successful re-fetch under fresh links). */
export const markValidated = (lesson: DownloadedLesson, now: number): DownloadedLesson => ({
  ...lesson,
  validatedAt: now,
  state: lessonAvailable({ ...lesson, state: 'available' }) ? 'available' : lesson.state,
});
