import { randomUUID } from 'node:crypto';

import { createTestClient, hasTestDb, resetDatabase } from '@repo/database/testing';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import { PrismaIndexUpdateRepository } from './infrastructure/prisma-index-update.repository';

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;

const repo = new PrismaIndexUpdateRepository();
const now = new Date('2026-06-20T00:00:00Z');

const enqueue = async (
  over: {
    courseId?: string;
    op?: 'upsert' | 'remove';
    sourceEventId?: string;
    tenantId?: string;
  } = {},
) => {
  const courseId = over.courseId ?? randomUUID();
  const op = over.op ?? 'upsert';
  const sourceEventId = over.sourceEventId ?? randomUUID();
  await repo.enqueue({
    id: randomUUID(),
    tenantId: over.tenantId ?? randomUUID(),
    courseId,
    op,
    dedupeKey: `${courseId}:${op}:${sourceEventId}`,
    now,
  });
  return { courseId, op, sourceEventId };
};

describe.skipIf(!hasTestDb)('047 PrismaIndexUpdateRepository (integration)', () => {
  const db = createTestClient();
  beforeEach(async () => {
    await resetDatabase(db);
  });
  afterAll(async () => {
    await db.$disconnect();
  });

  it('upsert on dedupeKey collapses a redelivered change to ONE row (SC-009)', async () => {
    const courseId = randomUUID();
    const sourceEventId = randomUUID();
    await enqueue({ courseId, sourceEventId });
    await enqueue({ courseId, sourceEventId }); // redelivery — same dedupeKey
    await enqueue({ courseId, sourceEventId }); // third time
    const rows = await db.searchIndexUpdate.findMany({ where: { courseId } });
    expect(rows.length).toBe(1);
  });

  it('claimBatch claims due pending rows and flips them to processing', async () => {
    await enqueue();
    await enqueue();
    const claimed = await repo.claimBatch(10);
    expect(claimed.length).toBe(2);
    const rows = await db.searchIndexUpdate.findMany();
    expect(rows.every((r) => r.status === 'processing')).toBe(true);
    // A second claim returns nothing — the rows are no longer pending.
    expect((await repo.claimBatch(10)).length).toBe(0);
  });

  it('does not claim rows whose availableAt is in the future (backoff gate)', async () => {
    const { courseId } = await enqueue();
    // Push availableAt a full day into the future (well beyond any test-env TZ skew on the
    // `timestamp without time zone` column) so the `available_at <= now()` gate excludes it.
    await db.searchIndexUpdate.updateMany({
      where: { courseId },
      data: { availableAt: new Date(Date.now() + 24 * 60 * 60 * 1000) },
    });
    expect((await repo.claimBatch(10)).length).toBe(0);
  });

  it('markProcessed sets processed; markFailed retries with backoff then routes to dead (DLQ)', async () => {
    await enqueue();
    const [claimed] = await repo.claimBatch(10);
    if (claimed === undefined) throw new Error('expected a claimed row');

    await repo.markProcessed(claimed.id, now);
    const processed = await db.searchIndexUpdate.findUnique({ where: { id: claimed.id } });
    expect(processed?.status).toBe('processed');
    expect(processed?.processedAt).not.toBeNull();

    // A fresh row exhausting attempts → dead.
    const { courseId } = await enqueue();
    const fresh = await db.searchIndexUpdate.findFirst({ where: { courseId } });
    if (fresh === null) throw new Error('expected a fresh row');
    await repo.markFailed(fresh.id, 1, 'transient', now); // attempts 1 → retry (pending, backoff)
    const retried = await db.searchIndexUpdate.findUnique({ where: { id: fresh.id } });
    expect(retried?.status).toBe('pending');
    expect(retried?.availableAt.getTime()).toBeGreaterThan(now.getTime());

    await repo.markFailed(fresh.id, 5, 'still failing', now); // attempts 5 → exhausted → dead
    const dead = await db.searchIndexUpdate.findUnique({ where: { id: fresh.id } });
    expect(dead?.status).toBe('dead');
  });
});
