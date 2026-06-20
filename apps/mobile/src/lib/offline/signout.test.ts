import { describe, expect, it, vi } from 'vitest';

import type { PendingCompletion, ReplayOutcome } from '../../offline/sync';
import { signOutWipe } from './signout';

const queue: PendingCompletion[] = [
  { courseId: 'c1', lessonId: 'l1', capturedAt: 1 },
  { courseId: 'c1', lessonId: 'l2', capturedAt: 2 },
];

const ok = (synced: number): ReplayOutcome => ({ synced, remaining: [] });

describe('SIGN-OUT-WIPES-DOWNLOADS (050, INV-7)', () => {
  it('best-effort flushes the queue, THEN wipes downloads + clears stores (in order)', async () => {
    const calls: string[] = [];
    const flushQueue = vi.fn(async () => {
      calls.push('flush');
      return ok(2);
    });
    const wipeDownloads = vi.fn(async () => {
      calls.push('wipe');
      return 4096;
    });
    const clearStores = vi.fn(async () => {
      calls.push('clear');
    });

    const result = await signOutWipe({ flushQueue, wipeDownloads, clearStores }, queue);

    expect(result).toEqual({ flushed: 2, bytesReclaimed: 4096, wiped: true });
    // Flush precedes the wipe; the wipe (downloads then stores) is unconditional.
    expect(calls).toEqual(['flush', 'wipe', 'clear']);
  });

  it('WIPES EVEN IF THE FLUSH FAILS (offline at sign-out — fail-closed for privacy)', async () => {
    const flushQueue = vi.fn(async (): Promise<ReplayOutcome> => {
      throw new Error('offline');
    });
    const wipeDownloads = vi.fn(async () => 100);
    const clearStores = vi.fn(async () => undefined);

    const result = await signOutWipe({ flushQueue, wipeDownloads, clearStores }, queue);

    expect(result.flushed).toBe(0); // nothing flushed
    expect(result.wiped).toBe(true); // but the wipe still ran
    expect(wipeDownloads).toHaveBeenCalledOnce();
    expect(clearStores).toHaveBeenCalledOnce();
  });

  it('clears stores even with an empty queue (no flush attempt, nothing left at rest)', async () => {
    const flushQueue = vi.fn(async () => ok(0));
    const wipeDownloads = vi.fn(async () => 0);
    const clearStores = vi.fn(async () => undefined);

    const result = await signOutWipe({ flushQueue, wipeDownloads, clearStores }, []);

    expect(flushQueue).not.toHaveBeenCalled(); // empty queue → no flush
    expect(clearStores).toHaveBeenCalledOnce();
    expect(result.wiped).toBe(true);
  });
});
