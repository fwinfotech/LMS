import { describe, expect, it, vi } from 'vitest';

import { completionKey, dedupe, enqueue, type PendingCompletion, replay } from './sync';

const c = (lessonId: string, capturedAt: number, courseId = 'course1'): PendingCompletion => ({
  courseId,
  lessonId,
  capturedAt,
});

describe('offline progress sync (032)', () => {
  it('dedupes by completion key, keeping the earliest capture', () => {
    const out = dedupe([c('l1', 200), c('l1', 100), c('l2', 150)]);
    expect(out.map((x) => `${completionKey(x)}@${x.capturedAt}`)).toEqual([
      'course1:l1@100',
      'course1:l2@150',
    ]);
  });

  it('enqueue is idempotent for the same lesson', () => {
    let q: PendingCompletion[] = [];
    q = enqueue(q, c('l1', 100));
    q = enqueue(q, c('l1', 300)); // same lesson again
    expect(q).toHaveLength(1);
    expect(q[0]?.capturedAt).toBe(100);
  });

  it('NO DUPLICATION: replaying with an always-succeeding send drains the queue once', async () => {
    const send = vi.fn(async () => true);
    const { remaining, synced } = await replay([c('l1', 1), c('l1', 2), c('l2', 3)], send);
    expect(synced).toBe(2); // l1 collapsed to one
    expect(remaining).toHaveLength(0);
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('NO LOSS: failed sends are kept for the next attempt', async () => {
    const send = vi.fn(async (item: PendingCompletion) => item.lessonId === 'l1');
    const { remaining, synced } = await replay([c('l1', 1), c('l2', 2)], send);
    expect(synced).toBe(1);
    expect(remaining.map((x) => x.lessonId)).toEqual(['l2']);
  });

  it('a thrown send is treated as failure (item retained), never crashing the sync', async () => {
    const send = vi.fn(async () => {
      throw new Error('offline');
    });
    const { remaining, synced } = await replay([c('l1', 1)], send);
    expect(synced).toBe(0);
    expect(remaining).toHaveLength(1);
  });

  it('is convergent: a second replay after success leaves an empty queue', async () => {
    const okSend = async () => true;
    const first = await replay([c('l1', 1)], okSend);
    const second = await replay(first.remaining, okSend);
    expect(second).toEqual({ remaining: [], synced: 0 });
  });
});
