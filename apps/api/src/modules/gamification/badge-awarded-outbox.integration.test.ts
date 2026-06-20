import { randomUUID } from 'node:crypto';

import { createTestClient, hasTestDb, resetDatabase } from '@repo/database/testing';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import { GamificationService } from './gamification.module';

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;

const svc = new GamificationService({ uuid: () => randomUUID() }, { now: () => new Date() });

/**
 * 033/024 — producer wiring: awarding a BADGE appends exactly one `BadgeAwarded` event to the outbox
 * inside the award transaction, so the single-owner notifications subscriber can consume it. A points-only
 * award (no badge) emits nothing; a duplicate award (same source) emits no second event.
 */
describe.skipIf(!hasTestDb)('033 BadgeAwarded outbox emit (024 producer)', () => {
  const db = createTestClient();
  beforeEach(async () => {
    await resetDatabase(db);
  });
  afterAll(async () => {
    await db.$disconnect();
  });

  it('a badge award emits exactly one BadgeAwarded outbox event', async () => {
    const tenantId = randomUUID();
    const learnerId = randomUUID();
    const sourceId = randomUUID();
    await svc.award({
      tenantId,
      learnerId,
      sourceType: 'course_completed',
      sourceId,
      badge: 'finisher',
    });

    const events = await db.outboxEvent.findMany({
      where: { eventType: 'BadgeAwarded', tenantId },
    });
    expect(events).toHaveLength(1);
    expect(events[0]?.payload).toMatchObject({ learnerId, badge: 'finisher' });

    // re-awarding the same source is idempotent — no duplicate award AND no second event.
    await svc.award({
      tenantId,
      learnerId,
      sourceType: 'course_completed',
      sourceId,
      badge: 'finisher',
    });
    expect(await db.outboxEvent.count({ where: { eventType: 'BadgeAwarded', tenantId } })).toBe(1);
  });

  it('a points-only award (no badge) emits no BadgeAwarded event', async () => {
    const tenantId = randomUUID();
    await svc.award({
      tenantId,
      learnerId: randomUUID(),
      sourceType: 'lesson_completed',
      sourceId: randomUUID(),
    });
    expect(await db.outboxEvent.count({ where: { eventType: 'BadgeAwarded', tenantId } })).toBe(0);
  });
});
