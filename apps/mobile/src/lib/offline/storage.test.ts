import { describe, expect, it } from 'vitest';

import { createMemoryStore } from '../../offline/store';
import { loadIndex, parseIndex, saveIndex, serializeIndex } from './storage';
import type { DownloadedLesson } from './types';

const lessons: DownloadedLesson[] = [
  {
    lessonId: 'l1',
    courseId: 'c1',
    state: 'available',
    bytes: 300,
    availableAt: 1_700_000_000_000,
    validatedAt: 1_700_000_000_000,
    items: [
      {
        itemId: 'i1',
        assetId: 'a1',
        kind: 'video',
        url: 'https://cdn.local/1',
        expiresAt: 1_700_000_900_000,
        state: 'available',
        bytes: 300,
        localPath: 'downloads/learner/l1/i1',
      },
    ],
  },
  {
    // A partial/in-progress lesson with a null availableAt and a null localPath (round-trip edge cases).
    lessonId: 'l2',
    courseId: 'c1',
    state: 'downloading',
    bytes: 0,
    availableAt: null,
    validatedAt: 1_700_000_000_000,
    items: [
      {
        itemId: 'i2',
        assetId: 'a2',
        kind: 'file',
        url: 'https://cdn.local/2',
        expiresAt: 1_700_000_900_000,
        state: 'pending',
        bytes: 0,
        localPath: null,
      },
    ],
  },
];

describe('download-index storage (de)serialization (050)', () => {
  it('serialize → parse is a deep-equal round-trip incl. null availableAt/localPath', () => {
    const round = parseIndex(serializeIndex(lessons));
    expect(round).toEqual(lessons);
  });

  it('parseIndex returns [] for null/garbage (resilient cache hydration)', () => {
    expect(parseIndex(null)).toEqual([]);
    expect(parseIndex('not json')).toEqual([]);
    expect(parseIndex('{"not":"an array"}')).toEqual([]);
  });

  it('persists and reloads the index through the KeyValueStore port (survives a restart)', async () => {
    const store = createMemoryStore();
    await saveIndex(store, lessons);
    // A fresh load (as on app restart) re-hydrates the exact index.
    expect(await loadIndex(store)).toEqual(lessons);
  });
});
