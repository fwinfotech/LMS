/**
 * T045 — CRITICAL PATH (SC-005, US3-AS2): the tamper-attempt. With the REAL consent_record
 * table, a direct UPDATE/DELETE on a seeded row is refused by the 009-authored append-only
 * trigger; the row is unchanged. (012 creates the table; 009 owns the enforcement.)
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { PrismaClient } from '@repo/database';
import {
  createHarness,
  createOrgWithOwner,
  type Harness,
  type TestOrg,
} from './helpers.js';
import { PRISMA } from '../src/database/database.module.js';

describe('consent_record immutability (T045, SC-005)', () => {
  let h: Harness;
  let org: TestOrg;
  let prisma: PrismaClient;

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
    prisma = h.app.get<PrismaClient>(PRISMA);
  });

  afterAll(async () => {
    await h.close();
  });

  async function seedRecord(): Promise<string> {
    const policy = await prisma.consentPolicy.create({
      data: {
        organizationId: org.orgId,
        key: `immut.${Date.now()}`,
        vertical: 'THERAPY',
        name: 'Immutability policy',
        status: 'ACTIVE',
        createdByAccountId: org.owner.accountId,
      },
    });
    const version = await prisma.consentPolicyVersion.create({
      data: {
        organizationId: org.orgId,
        policyId: policy.id,
        version: 1,
        effectiveFrom: new Date('2026-01-01T00:00:00.000Z'),
        bodyI18nKey: 'body',
        acknowledgmentLabelI18nKey: 'ack',
        publishedByAccountId: org.owner.accountId,
      },
    });
    const record = await prisma.consentRecord.create({
      data: {
        organizationId: org.orgId,
        policyId: policy.id,
        policyVersionId: version.id,
        decision: 'ACCEPT',
        subjectType: 'GUEST',
        subjectGuestId: 'g-immut',
        subjectKey: 'guest:g-immut',
        actorType: 'GUEST',
        actorGuestId: 'g-immut',
        correlationId: 'immut',
      },
    });
    return record.id;
  }

  it('a direct UPDATE on a consent_record row is REFUSED by the append-only trigger', async () => {
    const id = await seedRecord();
    await expect(
      prisma.$executeRawUnsafe(
        `UPDATE consent_record SET decision = 'WITHDRAW' WHERE id = $1`,
        id,
      ),
    ).rejects.toThrow(/append-only/i);
    // Unchanged.
    const row = await prisma.consentRecord.findUniqueOrThrow({ where: { id } });
    expect(row.decision).toBe('ACCEPT');
  });

  it('a direct DELETE on a consent_record row is REFUSED by the append-only trigger', async () => {
    const id = await seedRecord();
    await expect(
      prisma.$executeRawUnsafe(`DELETE FROM consent_record WHERE id = $1`, id),
    ).rejects.toThrow(/append-only/i);
    const row = await prisma.consentRecord.findUnique({ where: { id } });
    expect(row).not.toBeNull();
  });
});
