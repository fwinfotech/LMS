import { randomUUID } from 'node:crypto';

import { createTestClient, hasTestDb, resetDatabase } from '@repo/database/testing';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;

describe.skipIf(!hasTestDb)('041 schema constraints (partial-unique + uniques)', () => {
  const db = createTestClient();

  beforeEach(async () => {
    await resetDatabase(db);
  });
  afterAll(async () => {
    await db.$disconnect();
  });

  const makePool = async (tenantId: string, totalSeats = 5) => {
    const id = randomUUID();
    await db.seatPool.create({
      data: { id, tenantId, courseId: randomUUID(), totalSeats },
    });
    return id;
  };

  it('the partial-unique rejects a SECOND active assignment for the same (tenant, pool, learner)', async () => {
    const tenantId = randomUUID();
    const poolId = await makePool(tenantId);
    const learnerId = randomUUID();
    const courseId = randomUUID();
    await db.seatAssignment.create({
      data: { id: randomUUID(), tenantId, poolId, courseId, learnerId, status: 'assigned' },
    });
    await expect(
      db.seatAssignment.create({
        data: { id: randomUUID(), tenantId, poolId, courseId, learnerId, status: 'assigned' },
      }),
    ).rejects.toBeTruthy();
  });

  it('after the prior is revoked, a NEW active assignment for the same learner is allowed (reassignment)', async () => {
    const tenantId = randomUUID();
    const poolId = await makePool(tenantId);
    const learnerId = randomUUID();
    const courseId = randomUUID();
    const first = await db.seatAssignment.create({
      data: { id: randomUUID(), tenantId, poolId, courseId, learnerId, status: 'assigned' },
    });
    await db.seatAssignment.update({
      where: { id: first.id },
      data: { status: 'revoked', revokedAt: new Date() },
    });
    // reassignment now succeeds (the partial-unique only constrains status='assigned')
    await expect(
      db.seatAssignment.create({
        data: { id: randomUUID(), tenantId, poolId, courseId, learnerId, status: 'assigned' },
      }),
    ).resolves.toBeTruthy();
  });

  it('CouponRedemption unique rejects a second redemption per (tenant, invoiceId)', async () => {
    const tenantId = randomUUID();
    const coupon = await db.coupon.create({
      data: {
        id: randomUUID(),
        tenantId,
        code: 'C',
        kind: 'percent',
        percentBps: 1000,
        scope: 'any',
      },
    });
    const invoiceId = randomUUID();
    await db.couponRedemption.create({
      data: {
        id: randomUUID(),
        tenantId,
        couponId: coupon.id,
        learnerId: randomUUID(),
        invoiceId,
        discountCents: 10,
      },
    });
    await expect(
      db.couponRedemption.create({
        data: {
          id: randomUUID(),
          tenantId,
          couponId: coupon.id,
          learnerId: randomUUID(),
          invoiceId,
          discountCents: 20,
        },
      }),
    ).rejects.toBeTruthy();
  });

  it('Trial unique rejects a second trial per (tenant, learner, courseId); cross-tenant coexists', async () => {
    const tenantId = randomUUID();
    const learnerId = randomUUID();
    const courseId = randomUUID();
    await db.trial.create({
      data: { id: randomUUID(), tenantId, learnerId, courseId, expiresAt: new Date('2026-12-01') },
    });
    await expect(
      db.trial.create({
        data: {
          id: randomUUID(),
          tenantId,
          learnerId,
          courseId,
          expiresAt: new Date('2026-12-01'),
        },
      }),
    ).rejects.toBeTruthy();
    // another tenant's identical (learner, course) coexists (tenant isolation)
    await expect(
      db.trial.create({
        data: {
          id: randomUUID(),
          tenantId: randomUUID(),
          learnerId,
          courseId,
          expiresAt: new Date('2026-12-01'),
        },
      }),
    ).resolves.toBeTruthy();
  });
});
