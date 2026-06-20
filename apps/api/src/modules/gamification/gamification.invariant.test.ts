import { randomUUID } from 'node:crypto';

import { createTestClient, hasTestDb, resetDatabase } from '@repo/database/testing';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import type { Principal } from '../auth/application/policy.service';
import { GamificationService } from './gamification.module';

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;

const svc = new GamificationService({ uuid: () => randomUUID() }, { now: () => new Date() });
const learner = (tenantId: string, accountId: string): Principal => ({
  accountId,
  tenantId,
  role: 'learner',
});

describe.skipIf(!hasTestDb)('gamification (idempotent awards + leaderboard)', () => {
  const db = createTestClient();
  beforeEach(async () => {
    await resetDatabase(db);
  });
  afterAll(async () => {
    await db.$disconnect();
  });

  it('awards points idempotently per source event and ranks an org leaderboard', async () => {
    const tenantId = randomUUID();
    const a = randomUUID();
    const lessonId = randomUUID();
    await svc.award({ tenantId, learnerId: a, sourceType: 'lesson_completed', sourceId: lessonId });
    await svc.award({ tenantId, learnerId: a, sourceType: 'lesson_completed', sourceId: lessonId }); // dup → ignored
    await svc.award({
      tenantId,
      learnerId: a,
      sourceType: 'certificate_issued',
      sourceId: randomUUID(),
      badge: 'course_complete',
    });

    const stats = await svc.myStats(learner(tenantId, a));
    expect(stats.points).toBe(110); // 10 + 100
    expect(stats.badges).toContain('course_complete');
    expect(stats.awards).toBe(2);

    const b = randomUUID();
    await svc.award({
      tenantId,
      learnerId: b,
      sourceType: 'lesson_completed',
      sourceId: randomUUID(),
    });
    const board = await svc.leaderboard(learner(tenantId, a));
    expect(board[0]).toMatchObject({ rank: 1, learnerId: a, points: 110 });
  });

  it('awards never cross organizations (Art. IV)', async () => {
    const tenantId = randomUUID();
    const a = randomUUID();
    await svc.award({
      tenantId,
      learnerId: a,
      sourceType: 'lesson_completed',
      sourceId: randomUUID(),
    });
    expect((await svc.myStats(learner(randomUUID(), a))).points).toBe(0);
  });
});
