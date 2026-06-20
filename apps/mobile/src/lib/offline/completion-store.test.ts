import { describe, expect, it } from 'vitest';

import { loadQueue, saveQueue } from '../../offline/store';
import { completionKey, dedupe, enqueue, type PendingCompletion, replay } from '../../offline/sync';
import { type AsyncStorageLike, createAsyncStorageStore } from './async-storage-store';

/**
 * Completion-store persist/restore (050, FR-007 + INV-3/INV-4). The 032 offline completion queue is now
 * bound to the AsyncStorage-backed `KeyValueStore`, so captured completions survive an app restart and
 * replay idempotently (key = `${courseId}:${lessonId}`, which doubles as the Idempotency-Key).
 */
const makeMockAsyncStorage = (): AsyncStorageLike => {
  const dump = new Map<string, string>();
  return {
    getItem: async (k) => dump.get(k) ?? null,
    setItem: async (k, v) => {
      dump.set(k, v);
    },
    removeItem: async (k) => {
      dump.delete(k);
    },
  };
};

describe('persisted completion store round-trip (050)', () => {
  it('captured completions survive a simulated restart and stay pending until synced', async () => {
    const backing = makeMockAsyncStorage();

    // Session 1: capture two completions offline (one double-tapped → deduped by completion key).
    const store1 = createAsyncStorageStore(backing);
    let q: PendingCompletion[] = await loadQueue(store1);
    q = enqueue(q, { courseId: 'c1', lessonId: 'l1', capturedAt: 100 });
    q = enqueue(q, { courseId: 'c1', lessonId: 'l1', capturedAt: 300 }); // same lesson again (double-tap)
    q = enqueue(q, { courseId: 'c1', lessonId: 'l2', capturedAt: 200 });
    await saveQueue(store1, q);
    expect(q).toHaveLength(2); // INV-3: at most one per (course, lesson)

    // Session 2 (restart): a fresh store over the same backing re-hydrates the queue unchanged.
    const store2 = createAsyncStorageStore(backing);
    const restored = await loadQueue(store2);
    expect(restored).toEqual(q);
    // The completion key (courseId:lessonId) doubles as the Idempotency-Key on replay.
    expect(restored.map(completionKey)).toEqual(['c1:l1', 'c1:l2']);
  });

  it('INV-4 NO-LOSS / idempotent: replay drains once; a 409-style success is convergent', async () => {
    const backing = makeMockAsyncStorage();
    const store = createAsyncStorageStore(backing);
    let q = enqueue(enqueue([], { courseId: 'c1', lessonId: 'l1', capturedAt: 1 }), {
      courseId: 'c1',
      lessonId: 'l2',
      capturedAt: 2,
    });
    await saveQueue(store, q);

    // First sync: server records both (an already-recorded one would also resolve true → idempotent).
    const first = await replay(q, async () => true);
    expect(first.synced).toBe(2);
    await saveQueue(store, first.remaining);
    q = await loadQueue(store);
    expect(q).toEqual([]);

    // A second sync after success changes nothing (convergent, SC-004).
    const second = await replay(q, async () => true);
    expect(second).toEqual({ remaining: [], synced: 0 });
  });

  it('a failed send is RETAINED in the persisted queue for the next attempt (no-loss)', async () => {
    const backing = makeMockAsyncStorage();
    const store = createAsyncStorageStore(backing);
    const q = dedupe([
      { courseId: 'c1', lessonId: 'l1', capturedAt: 1 },
      { courseId: 'c1', lessonId: 'l2', capturedAt: 2 },
    ]);
    await saveQueue(store, q);

    // l1 sends OK, l2 fails → only l2 is retained, persisted, and survives a restart.
    const outcome = await replay(q, async (item) => item.lessonId === 'l1');
    await saveQueue(store, outcome.remaining);
    const restored = await loadQueue(createAsyncStorageStore(backing));
    expect(restored.map((c) => c.lessonId)).toEqual(['l2']);
  });
});
