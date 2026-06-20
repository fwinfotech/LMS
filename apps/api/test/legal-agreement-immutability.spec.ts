/**
 * Feature 026 — APPEND-ONLY (SC-001). With the REAL legal_agreement_acceptance table, a
 * direct UPDATE/DELETE on a seeded acceptance row is refused by the 009-authored append-only
 * trigger; the row is unchanged. (026 creates the table; 009 owns the enforcement.) A change
 * of standing is a NEW record, never an edit.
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

describe('legal_agreement_acceptance immutability (SC-001, APPEND-ONLY)', () => {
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

  async function seedAcceptance(): Promise<string> {
    const agreement = await prisma.legalAgreement.create({
      data: {
        organizationId: org.orgId,
        key: `immut.${Date.now()}`,
        agreementType: 'DPA',
        name: 'Immutability DPA',
        status: 'ACTIVE',
        createdByAccountId: org.owner.accountId,
      },
    });
    const version = await prisma.legalAgreementVersion.create({
      data: {
        organizationId: org.orgId,
        agreementId: agreement.id,
        version: 1,
        effectiveFrom: new Date('2026-01-01T00:00:00.000Z'),
        bodyI18nKey: 'body',
        publishedByAccountId: org.owner.accountId,
      },
    });
    const acceptance = await prisma.legalAgreementAcceptance.create({
      data: {
        organizationId: org.orgId,
        agreementId: agreement.id,
        agreementVersionId: version.id,
        acceptedByAccountId: org.owner.accountId,
        signerName: 'Original Signatory',
        correlationId: 'immut',
      },
    });
    return acceptance.id;
  }

  it('INVARIANT: a direct UPDATE on legal_agreement_acceptance is REFUSED by the append-only trigger', async () => {
    const id = await seedAcceptance();
    await expect(
      prisma.$executeRawUnsafe(
        `UPDATE legal_agreement_acceptance SET "signerName" = 'Tampered' WHERE id = $1`,
        id,
      ),
    ).rejects.toThrow(/append-only/i);
    // Unchanged.
    const row = await prisma.legalAgreementAcceptance.findUniqueOrThrow({
      where: { id },
    });
    expect(row.signerName).toBe('Original Signatory');
  });

  it('INVARIANT: a direct DELETE on legal_agreement_acceptance is REFUSED by the append-only trigger', async () => {
    const id = await seedAcceptance();
    await expect(
      prisma.$executeRawUnsafe(
        `DELETE FROM legal_agreement_acceptance WHERE id = $1`,
        id,
      ),
    ).rejects.toThrow(/append-only/i);
    const row = await prisma.legalAgreementAcceptance.findUnique({
      where: { id },
    });
    expect(row).not.toBeNull();
  });
});
