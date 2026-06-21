/**
 * Feature 029 — APPEND-ONLY DB-guard invariant (FR-002). The identity_verification ledger is
 * append-only + state-guarded at the DB level. A VERIFIED IdentityVerification CANNOT revert to
 * PENDING / REJECTED, its verifiedAt cannot be cleared, and the row cannot be DELETEd — the
 * identity_verification_immutable() trigger refuses each, leaving the row unchanged. A PENDING
 * row may still advance to VERIFIED (the legitimate proofing completion still works).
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
import { createMeeting } from './meetings-helpers.js';

describe('identity_verification immutability (feature 029, FR-002)', () => {
  let h: Harness;
  let org: TestOrg;
  let prisma: PrismaClient;
  let meetingId: string;

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
    prisma = h.app.get<PrismaClient>(PRISMA);
    const meeting = await createMeeting(h, org, org.owner.accessToken, {
      type: 'INSTANT',
      title: 'Identity immutability meeting',
      durationMinutes: 60,
    });
    meetingId = meeting.id;
  });

  afterAll(async () => {
    await h.close();
  });

  async function seedVerified(suffix: string): Promise<string> {
    const row = await prisma.identityVerification.create({
      data: {
        organizationId: org.orgId,
        meetingId,
        subjectKey: `guest:iv-${suffix}`,
        subjectType: 'GUEST',
        subjectGuestId: `iv-${suffix}`,
        status: 'VERIFIED',
        method: 'MOCK_AUTO',
        verifiedAt: new Date(),
        correlationId: `iv-${suffix}`,
      },
    });
    return row.id;
  }

  it('a VERIFIED row CANNOT revert to PENDING (the state-guard trigger refuses)', async () => {
    const id = await seedVerified('revert-pending');
    await expect(
      prisma.$executeRawUnsafe(
        `UPDATE identity_verification SET status = 'PENDING' WHERE id = $1`,
        id,
      ),
    ).rejects.toThrow(/revert from VERIFIED|append-only/i);
    const row = await prisma.identityVerification.findUniqueOrThrow({ where: { id } });
    expect(row.status).toBe('VERIFIED');
  });

  it('a VERIFIED row CANNOT revert to REJECTED', async () => {
    const id = await seedVerified('revert-rejected');
    await expect(
      prisma.$executeRawUnsafe(
        `UPDATE identity_verification SET status = 'REJECTED' WHERE id = $1`,
        id,
      ),
    ).rejects.toThrow(/revert from VERIFIED|append-only/i);
    const row = await prisma.identityVerification.findUniqueOrThrow({ where: { id } });
    expect(row.status).toBe('VERIFIED');
  });

  it('verifiedAt cannot be cleared on a VERIFIED row', async () => {
    const id = await seedVerified('clear-verifiedat');
    await expect(
      prisma.$executeRawUnsafe(
        `UPDATE identity_verification SET "verifiedAt" = NULL WHERE id = $1`,
        id,
      ),
    ).rejects.toThrow(/verifiedAt cannot be cleared|append-only/i);
    const row = await prisma.identityVerification.findUniqueOrThrow({ where: { id } });
    expect(row.verifiedAt).not.toBeNull();
  });

  it('a VERIFIED row CANNOT be DELETEd (append-only)', async () => {
    const id = await seedVerified('no-delete');
    await expect(
      prisma.$executeRawUnsafe(`DELETE FROM identity_verification WHERE id = $1`, id),
    ).rejects.toThrow(/append-only|DELETE refused/i);
    const row = await prisma.identityVerification.findUnique({ where: { id } });
    expect(row).not.toBeNull();
  });

  it('a PENDING row may still legitimately advance to VERIFIED (the ceremony completion works)', async () => {
    const pending = await prisma.identityVerification.create({
      data: {
        organizationId: org.orgId,
        meetingId,
        subjectKey: 'guest:iv-pending-advance',
        subjectType: 'GUEST',
        subjectGuestId: 'iv-pending-advance',
        status: 'PENDING',
        correlationId: 'iv-pending-advance',
      },
    });
    const updated = await prisma.identityVerification.update({
      where: { id: pending.id },
      data: { status: 'VERIFIED', verifiedAt: new Date() },
    });
    expect(updated.status).toBe('VERIFIED');
  });
});
