/**
 * Feature 023 — US3 CRITICAL PATH (FR-005): the guardian ceremony is APPEND-ONLY + state-
 * guarded at the DB level. A VERIFIED GuardianConsentVerification CANNOT revert to PENDING /
 * REJECTED, its verifiedAt cannot be cleared, and the row cannot be DELETEd — the
 * guardian_verification_immutable() trigger refuses each, leaving the row unchanged. A PENDING
 * row may still advance to VERIFIED (the legitimate ceremony completion still works).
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

describe('guardian_consent_verification immutability (feature 023, FR-005)', () => {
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

  async function seedVerified(): Promise<string> {
    const policy = await prisma.consentPolicy.create({
      data: {
        organizationId: org.orgId,
        key: `gv.${Date.now()}.${Math.random().toString(36).slice(2)}`,
        vertical: 'THERAPY',
        name: 'Guardian immutability policy',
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
    const verification = await prisma.guardianConsentVerification.create({
      data: {
        organizationId: org.orgId,
        subjectKey: 'guest:gv-immut',
        subjectType: 'GUEST',
        subjectGuestId: 'gv-immut',
        policyId: policy.id,
        policyVersionId: version.id,
        guardianActorType: 'SYSTEM',
        status: 'VERIFIED',
        verifiedAt: new Date(),
        declaredByAccountId: org.owner.accountId,
        correlationId: 'gv-immut',
      },
    });
    return verification.id;
  }

  it('a VERIFIED row CANNOT revert to PENDING (the state-guard trigger refuses)', async () => {
    const id = await seedVerified();
    await expect(
      prisma.$executeRawUnsafe(
        `UPDATE guardian_consent_verification SET status = 'PENDING' WHERE id = $1`,
        id,
      ),
    ).rejects.toThrow(/revert from VERIFIED|append-only/i);
    const row = await prisma.guardianConsentVerification.findUniqueOrThrow({ where: { id } });
    expect(row.status).toBe('VERIFIED');
  });

  it('a VERIFIED row CANNOT revert to REJECTED', async () => {
    const id = await seedVerified();
    await expect(
      prisma.$executeRawUnsafe(
        `UPDATE guardian_consent_verification SET status = 'REJECTED' WHERE id = $1`,
        id,
      ),
    ).rejects.toThrow(/revert from VERIFIED|append-only/i);
    const row = await prisma.guardianConsentVerification.findUniqueOrThrow({ where: { id } });
    expect(row.status).toBe('VERIFIED');
  });

  it('verifiedAt cannot be cleared on a VERIFIED row', async () => {
    const id = await seedVerified();
    await expect(
      prisma.$executeRawUnsafe(
        `UPDATE guardian_consent_verification SET "verifiedAt" = NULL WHERE id = $1`,
        id,
      ),
    ).rejects.toThrow(/verifiedAt cannot be cleared|append-only/i);
    const row = await prisma.guardianConsentVerification.findUniqueOrThrow({ where: { id } });
    expect(row.verifiedAt).not.toBeNull();
  });

  it('a VERIFIED row CANNOT be DELETEd (append-only)', async () => {
    const id = await seedVerified();
    await expect(
      prisma.$executeRawUnsafe(`DELETE FROM guardian_consent_verification WHERE id = $1`, id),
    ).rejects.toThrow(/append-only|DELETE refused/i);
    const row = await prisma.guardianConsentVerification.findUnique({ where: { id } });
    expect(row).not.toBeNull();
  });

  it('a PENDING row may still legitimately advance to VERIFIED (the ceremony completion works)', async () => {
    const policy = await prisma.consentPolicy.create({
      data: {
        organizationId: org.orgId,
        key: `gv.pending.${Date.now()}.${Math.random().toString(36).slice(2)}`,
        vertical: 'THERAPY',
        name: 'Pending advance policy',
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
    const pending = await prisma.guardianConsentVerification.create({
      data: {
        organizationId: org.orgId,
        subjectKey: 'guest:gv-pending',
        subjectType: 'GUEST',
        subjectGuestId: 'gv-pending',
        policyId: policy.id,
        policyVersionId: version.id,
        guardianActorType: 'SYSTEM',
        status: 'PENDING',
        declaredByAccountId: org.owner.accountId,
        correlationId: 'gv-pending',
      },
    });
    const updated = await prisma.guardianConsentVerification.update({
      where: { id: pending.id },
      data: { status: 'VERIFIED', verifiedAt: new Date() },
    });
    expect(updated.status).toBe('VERIFIED');
  });
});
