import { createTestClient, hasTestDb, resetDatabase } from '@repo/database/testing';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import { appendToOutbox, OutboxDispatcher, OutboxRepository } from './outbox';

const event = (name: string) => ({ name, occurredAt: new Date(), payload: { k: 'v' } });
const args = {
  aggregateType: 'Course',
  aggregateId: 'c1',
  tenantId: '00000000-0000-7000-8000-000000000001',
};

describe.skipIf(!hasTestDb)('outbox (integration)', () => {
  const db = createTestClient();
  const repo = new OutboxRepository(db);
  beforeEach(async () => {
    await resetDatabase(db);
  });
  afterAll(async () => {
    await db.$disconnect();
  });

  it('claims a pending event once (no double-claim) and marks it processed', async () => {
    await appendToOutbox(db, event('CoursePublished'), args);

    const first = await repo.claimBatch(10);
    expect(first).toHaveLength(1);
    expect(first[0]?.envelope.eventType).toBe('CoursePublished');

    // already 'processing' -> a second claim returns nothing
    expect(await repo.claimBatch(10)).toHaveLength(0);

    await repo.markProcessed(first[0]!.id);
    const row = await db.outboxEvent.findUnique({ where: { id: first[0]!.id } });
    expect(row?.status).toBe('processed');
  });

  it('routes to the DLQ (status dead) after retries are exhausted', async () => {
    await appendToOutbox(db, event('GradeCalculated'), args);
    const [row] = await repo.claimBatch(10);
    // exhaust attempts directly
    await repo.markFailed(row!.id, 5, 'boom');
    const dead = await db.outboxEvent.findUnique({ where: { id: row!.id } });
    expect(dead?.status).toBe('dead');
    expect(dead?.lastError).toContain('boom');
  });

  it('dispatcher delivers a claimed event to the handler', async () => {
    await appendToOutbox(db, event('LearnerEnrolled'), args);
    const delivered: string[] = [];
    const dispatcher = new OutboxDispatcher(repo, async (r) => {
      delivered.push(r.envelope.eventType);
    });
    const result = await dispatcher.tick(10);
    expect(result).toEqual({ processed: 1, failed: 0 });
    expect(delivered).toEqual(['LearnerEnrolled']);
  });
});
