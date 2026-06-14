import { randomUUID } from 'node:crypto';

import { createTestClient, hasTestDb, resetDatabase } from '@repo/database/testing';
import type { AuditRecordPort } from '@repo/shared-kernel';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import { ConsentService } from './application/consent.service';
import { CryptoShredService } from './infrastructure/crypto-shred.service';
import {
  PrismaConsentLedger,
  PrismaConsentPurposeRepository,
} from './infrastructure/prisma-consent.repository';

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;

const ledger = new PrismaConsentLedger();
const consent = new ConsentService(
  ledger,
  new PrismaConsentPurposeRepository(),
  new CryptoShredService(),
  { uuid: () => randomUUID() },
  { now: () => new Date() },
  { record: async () => {} } as AuditRecordPort,
);

describe.skipIf(!hasTestDb)('consent safety invariants (Art. II/IV/VI)', () => {
  const db = createTestClient();
  beforeEach(async () => {
    await resetDatabase(db);
  });
  afterAll(async () => {
    await db.$disconnect();
  });

  it('the consent ledger is append-only — UPDATE and DELETE are blocked by the DB', async () => {
    const id = randomUUID();
    await ledger.append({
      id,
      tenantId: randomUUID(),
      subjectId: randomUUID(),
      purpose: 'marketing',
      basis: 'consent',
      granted: true,
      wordingVersion: 'v1',
      evidence: {},
    });
    await expect(
      db.$executeRawUnsafe(`UPDATE "consent_record" SET granted = false WHERE id = '${id}'`),
    ).rejects.toThrow(/append-only/);
    await expect(
      db.$executeRawUnsafe(`DELETE FROM "consent_record" WHERE id = '${id}'`),
    ).rejects.toThrow(/append-only/);
  });

  it('a consent-gated purpose is denied while consent is absent or withdrawn (FR-005)', async () => {
    const tenantId = randomUUID();
    const subjectId = randomUUID();
    expect(await consent.isGranted(tenantId, subjectId, 'marketing')).toBe(false); // absent → deny
    await consent.record(tenantId, subjectId, 'marketing', true, {});
    expect(await consent.isGranted(tenantId, subjectId, 'marketing')).toBe(true); // granted → allow
    await consent.record(tenantId, subjectId, 'marketing', false, {});
    expect(await consent.isGranted(tenantId, subjectId, 'marketing')).toBe(false); // withdrawn → deny
  });

  it('consent is invisible across organizations (Art. IV)', async () => {
    const tenantA = randomUUID();
    const tenantB = randomUUID();
    const subjectId = randomUUID();
    await consent.record(tenantA, subjectId, 'analytics', true, {});
    expect(await consent.isGranted(tenantA, subjectId, 'analytics')).toBe(true);
    expect(await consent.isGranted(tenantB, subjectId, 'analytics')).toBe(false);
    expect(await ledger.listForSubject(tenantB, subjectId)).toHaveLength(0);
  });
});
