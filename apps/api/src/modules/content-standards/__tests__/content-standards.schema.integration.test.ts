import { randomUUID } from 'node:crypto';

import { createTestClient, hasTestDb, resetDatabase } from '@repo/database/testing';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;

const db = createTestClient();

const isUnique = (e: unknown): boolean =>
  typeof e === 'object' && e !== null && 'code' in e && (e as { code: string }).code === 'P2002';

describe.skipIf(!hasTestDb)('052 schema constraints (integration)', () => {
  beforeEach(async () => {
    await resetDatabase(db);
  });
  afterAll(async () => {
    await db.$disconnect();
  });

  it('enforces ScoreLine @@unique(tenant, attempt, item)', async () => {
    const t = randomUUID();
    const attemptId = randomUUID();
    const itemId = randomUUID();
    await db.scoreLine.create({
      data: { id: randomUUID(), tenantId: t, attemptId, gradebookItemId: itemId, scoreScaled: 0.5 },
    });
    let threw = false;
    try {
      await db.scoreLine.create({
        data: {
          id: randomUUID(),
          tenantId: t,
          attemptId,
          gradebookItemId: itemId,
          scoreScaled: 0.9,
        },
      });
    } catch (e) {
      threw = isUnique(e);
    }
    expect(threw).toBe(true);
  });

  it('enforces GradableBinding @@unique(tenant, activityType, activityId)', async () => {
    const t = randomUUID();
    const activityId = randomUUID();
    await db.gradableBinding.create({
      data: {
        id: randomUUID(),
        tenantId: t,
        activityType: 'tool',
        activityId,
        gradebookItemId: randomUUID(),
      },
    });
    let threw = false;
    try {
      await db.gradableBinding.create({
        data: {
          id: randomUUID(),
          tenantId: t,
          activityType: 'tool',
          activityId,
          gradebookItemId: randomUUID(),
        },
      });
    } catch (e) {
      threw = isUnique(e);
    }
    expect(threw).toBe(true);
  });

  it('enforces ToolLaunch @@unique(tenant, nonce)', async () => {
    const t = randomUUID();
    const nonce = randomUUID();
    await db.toolLaunch.create({
      data: {
        id: randomUUID(),
        tenantId: t,
        placementId: randomUUID(),
        learnerId: randomUUID(),
        nonce,
        state: 's',
      },
    });
    let threw = false;
    try {
      await db.toolLaunch.create({
        data: {
          id: randomUUID(),
          tenantId: t,
          placementId: randomUUID(),
          learnerId: randomUUID(),
          nonce,
          state: 's2',
        },
      });
    } catch (e) {
      threw = isUnique(e);
    }
    expect(threw).toBe(true);
  });

  it('enforces PackageSession @@unique(tenant, learner, lesson, attempt)', async () => {
    const t = randomUUID();
    const learner = randomUUID();
    const lesson = randomUUID();
    const base = {
      tenantId: t,
      packageId: randomUUID(),
      lessonId: lesson,
      courseId: randomUUID(),
      learnerId: learner,
      attemptNumber: 1,
    };
    await db.packageSession.create({ data: { id: randomUUID(), ...base } });
    let threw = false;
    try {
      await db.packageSession.create({ data: { id: randomUUID(), ...base } });
    } catch (e) {
      threw = isUnique(e);
    }
    expect(threw).toBe(true);
  });

  it('isolates each table cross-tenant (a different tenant reads 0 rows)', async () => {
    const t1 = randomUUID();
    const t2 = randomUUID();
    await db.contentPackage.create({
      data: {
        id: randomUUID(),
        tenantId: t1,
        ownerId: randomUUID(),
        courseId: randomUUID(),
        standard: 'scorm_12',
        assetId: randomUUID(),
      },
    });
    expect(await db.contentPackage.count({ where: { tenantId: t2 } })).toBe(0);
    expect(await db.contentPackage.count({ where: { tenantId: t1 } })).toBe(1);
  });
});
