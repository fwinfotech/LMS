import { createTestClient, hasTestDb, resetDatabase } from '@repo/database/testing';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import { appendToOutbox, OutboxDispatcher, OutboxRepository } from './outbox';

/**
 * INV(098) — the outbox is shared by two relays (apps/worker and the in-API recovery worker) with disjoint
 * subscriber sets. A relay must claim ONLY the event types it owns: claiming a foreign-owned row and then
 * "skipping" it (no subscriber) marked it processed forever, racing away GDPR export/erasure + GST invoice
 * events (review C3). This proves the typed claim plus the stuck-`processing` reaper.
 */
const event = (name: string) => ({ name, occurredAt: new Date(), payload: { k: 'v' } });
const args = {
  aggregateType: 'Course',
  aggregateId: 'c1',
  tenantId: '00000000-0000-7000-8000-000000000001',
};

describe.skipIf(!hasTestDb)(
  'INV(098): outbox typed-claim never drops a foreign relay’s events',
  () => {
    const db = createTestClient();
    const repo = new OutboxRepository(db);
    beforeEach(async () => {
      await resetDatabase(db);
    });
    afterAll(async () => {
      await db.$disconnect();
    });

    it('two disjoint-owner relays each deliver only their own events; none are dropped', async () => {
      const WORKER_TYPES = ['CoursePublished'];
      const RECOVERY_TYPES = ['ErasureRequested'];
      await appendToOutbox(db, event('CoursePublished'), args);
      await appendToOutbox(db, event('ErasureRequested'), args);

      const workerSeen: string[] = [];
      const recoverySeen: string[] = [];
      // Each relay mimics the real ones: its handler skips ("no subscriber") an event it does not own.
      const worker = new OutboxDispatcher(
        repo,
        async (r) => {
          if (WORKER_TYPES.includes(r.envelope.eventType)) workerSeen.push(r.envelope.eventType);
        },
        { ownedEventTypes: WORKER_TYPES },
      );
      const recovery = new OutboxDispatcher(
        repo,
        async (r) => {
          if (RECOVERY_TYPES.includes(r.envelope.eventType))
            recoverySeen.push(r.envelope.eventType);
        },
        { ownedEventTypes: RECOVERY_TYPES },
      );

      // The worker relay ticks FIRST. Pre-fix it would claim the ErasureRequested row, skip it as foreign,
      // and mark it processed — permanently dropping it. With the typed claim it never claims it.
      await worker.tick(10);
      await recovery.tick(10);

      expect(workerSeen).toEqual(['CoursePublished']);
      expect(recoverySeen).toEqual(['ErasureRequested']); // [] before the fix — the dropped event
      const rows = await db.outboxEvent.findMany();
      expect(rows.every((r) => r.status === 'processed')).toBe(true);
    });

    it('an empty owned-set claims nothing (a relay with no subscribers is a no-op)', async () => {
      await appendToOutbox(db, event('CoursePublished'), args);
      expect(await repo.claimBatch(10, [])).toHaveLength(0);
    });

    it('reapStuckProcessing returns a crashed-mid-flight row to pending so its owner re-claims it', async () => {
      await appendToOutbox(db, event('CoursePublished'), args);
      const [row] = await repo.claimBatch(10, ['CoursePublished']); // 'processing', lease in the future
      expect(row).toBeDefined();
      // Simulate the relay dying mid-tick: let the lease expire.
      await db.outboxEvent.update({
        where: { id: row!.id },
        data: { availableAt: new Date(Date.now() - 1000) },
      });
      expect(await repo.reapStuckProcessing()).toBe(1);
      const back = await db.outboxEvent.findUnique({ where: { id: row!.id } });
      expect(back?.status).toBe('pending');
      expect(await repo.claimBatch(10, ['CoursePublished'])).toHaveLength(1);
    });
  },
);
