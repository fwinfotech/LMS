/**
 * Pure download-driving orchestration (050). Fetches each pending/failed item of a planned lesson through
 * injected effects (`fetchItem` over the FileSystemPort, `removeLesson` for cleanup) and the pure core,
 * enforcing the per-learner budget as bytes land — NEVER auto-evicting (FR-006/INV-5), and never presenting
 * a partial/failed lesson as available (INV-1). Extracted from `DownloadProvider` so the orchestration is
 * unit-testable without rendering. `now`/`budget` are injected (Art. III).
 */
import { STORAGE_BUDGET_BYTES } from './config';
import {
  budgetRemaining,
  fitsInBudget,
  lessonAvailable,
  markItemDone,
  markItemFailed,
} from './download-manager';
import { itemPath } from './file-system';
import type { DownloadedLesson } from './types';

export interface DriveEffects {
  /** Fetch the bytes at `url` to `localPath`; resolves the written byte count or throws on failure. */
  fetchItem: (localPath: string, url: string) => Promise<number>;
  /** Remove a lesson's stored bytes (used when the budget is exceeded mid-download). */
  removeLesson: (learnerId: string, lessonId: string) => Promise<number>;
  now: () => number;
}

export interface DriveResult {
  lesson: DownloadedLesson;
  available: boolean;
  storageFull: boolean;
}

/**
 * Drive a planned lesson to completion against `others` (the already-downloaded set, for budget accounting).
 * Returns the resulting lesson plus whether it is available and whether the budget was exhausted.
 */
export const driveDownload = async (
  planned: DownloadedLesson,
  others: readonly DownloadedLesson[],
  learnerId: string,
  effects: DriveEffects,
  budget = STORAGE_BUDGET_BYTES,
): Promise<DriveResult> => {
  let lesson = planned;

  // If there is no remaining budget at all, refuse without fetching anything (SC-007).
  if (budgetRemaining(others, budget) <= 0) {
    return { lesson: { ...lesson, state: 'failed' }, available: false, storageFull: true };
  }

  // Snapshot the item ids that still need fetching at the START of this pass. We attempt EACH at most once
  // per pass — a failure in this pass is left `failed` for an explicit `retry()`, never re-attempted in the
  // same loop (which would spin forever on a persistently failing item).
  const toFetch = lesson.items
    .filter((i) => i.state === 'pending' || i.state === 'failed')
    .map((i) => i.itemId);

  let storageFull = false;
  for (const itemId of toFetch) {
    const item = lesson.items.find((i) => i.itemId === itemId);
    if (item === undefined) continue;
    const path = itemPath(learnerId, lesson.lessonId, item.itemId);
    try {
      const bytes = await effects.fetchItem(path, item.url);
      // Enforce the per-learner budget as bytes land — stop and clean up rather than auto-evict (INV-5).
      if (!fitsInBudget(others, lesson.bytes + bytes, budget)) {
        await effects.removeLesson(learnerId, lesson.lessonId);
        lesson = markItemFailed(lesson, item.itemId);
        storageFull = true;
        break;
      }
      lesson = markItemDone(lesson, item.itemId, bytes, path, effects.now());
    } catch {
      lesson = markItemFailed(lesson, item.itemId);
    }
  }

  return { lesson, available: lessonAvailable(lesson), storageFull };
};
