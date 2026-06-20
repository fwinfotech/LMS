import { describe, expect, it } from 'vitest';

import { loadQueue, saveQueue } from '../../offline/store';
import type { PendingCompletion } from '../../offline/sync';
import { type AsyncStorageLike, createAsyncStorageStore } from './async-storage-store';
import { loadIndex, saveIndex } from './storage';
import type { DownloadedLesson } from './types';

/** A mock AsyncStorage that simulates a restart by surviving across `createAsyncStorageStore` instances. */
const makeMockAsyncStorage = (): AsyncStorageLike & { dump: Map<string, string> } => {
  const dump = new Map<string, string>();
  return {
    dump,
    getItem: async (k) => dump.get(k) ?? null,
    setItem: async (k, v) => {
      dump.set(k, v);
    },
    removeItem: async (k) => {
      dump.delete(k);
    },
  };
};

const queue: PendingCompletion[] = [{ courseId: 'c1', lessonId: 'l1', capturedAt: 1 }];
const index: DownloadedLesson[] = [
  {
    lessonId: 'l1',
    courseId: 'c1',
    state: 'available',
    bytes: 10,
    availableAt: 1,
    validatedAt: 1,
    items: [
      {
        itemId: 'i1',
        assetId: 'a1',
        kind: 'video',
        url: 'u',
        expiresAt: 9,
        state: 'available',
        bytes: 10,
        localPath: 'p',
      },
    ],
  },
];

describe('AsyncStorageStore binding (050)', () => {
  it('set/get/remove round-trip', async () => {
    const store = createAsyncStorageStore(makeMockAsyncStorage());
    await store.setItem('k', 'v');
    expect(await store.getItem('k')).toBe('v');
    await store.removeItem?.('k');
    expect(await store.getItem('k')).toBeNull();
  });

  it('a re-hydrated queue + index survive a simulated restart (same underlying storage, new store)', async () => {
    const backing = makeMockAsyncStorage();
    // Session 1: write the queue + index.
    const store1 = createAsyncStorageStore(backing);
    await saveQueue(store1, queue);
    await saveIndex(store1, index);

    // Session 2 (restart): a brand-new store over the SAME backing storage re-hydrates everything.
    const store2 = createAsyncStorageStore(backing);
    expect(await loadQueue(store2)).toEqual(queue);
    expect(await loadIndex(store2)).toEqual(index);
  });
});
