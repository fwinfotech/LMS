import { describe, expect, it, vi } from 'vitest';

import { lessonAvailable, planIndex } from './download-manager';
import { driveDownload } from './drive';
import { makeItemFetcher } from './fetcher';
import { createMemoryFileSystem, itemPath } from './file-system';
import type { DownloadIndexView } from './types';

const T0 = 1_700_000_000_000;
const now = () => T0;

const view = (sizes: number[]): DownloadIndexView => ({
  lessonId: 'lesson-1',
  courseId: 'course-1',
  items: sizes.map((sizeBytes, i) => ({
    itemId: `item-${i}`,
    assetId: `asset-${i}`,
    kind: 'video',
    url: `https://cdn.local/${i}`,
    expiresAt: new Date(T0 + 15 * 60 * 1000).toISOString(),
    sizeBytes,
  })),
});

/** A filesystem whose fetched byte counts come from a url→size map. */
const fsFor = (sizeByUrl: Record<string, number>) =>
  createMemoryFileSystem(async (url) => new Uint8Array(sizeByUrl[url] ?? 0));

describe('driveDownload orchestration (050, provider core)', () => {
  it('reaches AVAILABLE only when every item finishes (INV-1)', async () => {
    const fs = fsFor({ 'https://cdn.local/0': 100, 'https://cdn.local/1': 100 });
    const effects = { fetchItem: makeItemFetcher(fs), removeLesson: fs.removeLesson.bind(fs), now };
    const res = await driveDownload(
      planIndex(view([100, 100]), T0),
      [],
      'learner-1',
      effects,
      1000,
    );
    expect(res.available).toBe(true);
    expect(res.lesson.state).toBe('available');
    expect(res.lesson.bytes).toBe(200);
    // Bytes are written under the per-learner/lesson path.
    expect(await fs.readItem(itemPath('learner-1', 'lesson-1', 'item-0'))).not.toBeNull();
  });

  it('a FAILED item keeps the lesson out of available and is retryable (INV-1)', async () => {
    // The second item's fetch throws.
    const fs = createMemoryFileSystem(async (url) => {
      if (url.endsWith('/1')) throw new Error('network');
      return new Uint8Array(100);
    });
    const effects = { fetchItem: makeItemFetcher(fs), removeLesson: fs.removeLesson.bind(fs), now };
    const first = await driveDownload(
      planIndex(view([100, 100]), T0),
      [],
      'learner-1',
      effects,
      1000,
    );
    expect(first.available).toBe(false);
    expect(first.lesson.state).toBe('failed');

    // Retry with a now-working filesystem completes the lesson.
    const fsOk = fsFor({ 'https://cdn.local/0': 100, 'https://cdn.local/1': 100 });
    const retryEffects = {
      fetchItem: makeItemFetcher(fsOk),
      removeLesson: fsOk.removeLesson.bind(fsOk),
      now,
    };
    const second = await driveDownload(
      { ...first.lesson, state: 'downloading' },
      [],
      'learner-1',
      retryEffects,
      1000,
    );
    expect(second.available).toBe(true);
    expect(lessonAvailable(second.lesson)).toBe(true);
  });

  it('STORAGE-FULL: refuses when no budget remains, presenting no partial item as available (SC-007)', async () => {
    const fs = fsFor({ 'https://cdn.local/0': 100 });
    const fetchItem = vi.fn(makeItemFetcher(fs));
    const effects = { fetchItem, removeLesson: fs.removeLesson.bind(fs), now };
    // `others` already uses the full 200-byte budget → nothing remains.
    const others = [
      {
        lessonId: 'lesson-9',
        courseId: 'course-1',
        state: 'available' as const,
        bytes: 200,
        availableAt: T0,
        validatedAt: T0,
        items: [],
      },
    ];
    const res = await driveDownload(planIndex(view([100]), T0), others, 'learner-1', effects, 200);
    expect(res.storageFull).toBe(true);
    expect(res.available).toBe(false);
    expect(fetchItem).not.toHaveBeenCalled(); // refused before fetching anything
  });

  it('STORAGE-FULL mid-download: stops and cleans up rather than auto-evicting (INV-5)', async () => {
    // First item 100 fits; second item 100 would exceed the 150 budget → stop + cleanup, no auto-evict.
    const fs = fsFor({ 'https://cdn.local/0': 100, 'https://cdn.local/1': 100 });
    const removeLesson = vi.fn(fs.removeLesson.bind(fs));
    const effects = { fetchItem: makeItemFetcher(fs), removeLesson, now };
    const res = await driveDownload(planIndex(view([100, 100]), T0), [], 'learner-1', effects, 150);
    expect(res.storageFull).toBe(true);
    expect(res.available).toBe(false);
    // It removed THIS lesson's partial bytes (cleanup), never another learner's/lesson's downloads.
    expect(removeLesson).toHaveBeenCalledWith('learner-1', 'lesson-1');
  });
});
