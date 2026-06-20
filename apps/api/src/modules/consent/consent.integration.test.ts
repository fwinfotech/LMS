import { randomUUID } from 'node:crypto';

import { createTestClient, hasTestDb, resetDatabase } from '@repo/database/testing';
import type { AuditRecordPort } from '@repo/shared-kernel';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import { ConsentService } from './application/consent.service';
import { DataRightsService } from './application/data-rights.service';
import { ErasureExecutor } from './application/erasure-executor.service';
import { ExportFulfiller } from './application/export-fulfiller.service';
import { SubjectDataRegistry } from './application/subject-data.registry';
import { NothingToWithdrawError, SubjectErasedError, UnknownPurposeError } from './domain/errors';
import type { SubjectDataEraser } from './domain/ports';
import { AccountPiiAdapter } from './infrastructure/account-pii.adapter';
import { ConsentDataProvider } from './infrastructure/consent-data.provider';
import { CryptoShredService } from './infrastructure/crypto-shred.service';
import { ExportArtifactEraser } from './infrastructure/export-artifact.eraser';
import {
  PrismaConsentLedger,
  PrismaConsentPurposeRepository,
  PrismaDataExportRepository,
  PrismaErasureRepository,
} from './infrastructure/prisma-consent.repository';

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;

const ledger = new PrismaConsentLedger();
const purposes = new PrismaConsentPurposeRepository();
const exportsRepo = new PrismaDataExportRepository();
const erasuresRepo = new PrismaErasureRepository();
const shred = new CryptoShredService();
const accountPii = new AccountPiiAdapter();
const consentData = new ConsentDataProvider(ledger);
const ids = { uuid: () => randomUUID() };
const clock = { now: () => new Date() };
const audit: AuditRecordPort = { record: async () => {} };

const consent = new ConsentService(ledger, purposes, shred, ids, clock, audit);
const exportEraser = new ExportArtifactEraser(exportsRepo);
const registry = new SubjectDataRegistry();
registry.registerProvider(consentData);
registry.registerProvider(accountPii);
registry.registerEraser(accountPii);
registry.registerEraser(exportEraser);
const fulfiller = new ExportFulfiller(registry, exportsRepo, clock);
const executor = new ErasureExecutor(erasuresRepo, shred, registry, audit, clock);
const rights = new DataRightsService(
  exportsRepo,
  erasuresRepo,
  shred,
  ids,
  clock,
  audit,
  fulfiller,
  executor,
);

describe.skipIf(!hasTestDb)('consent + data rights (integration)', () => {
  const db = createTestClient();
  const seedAccount = async (tenantId: string, email = 's@x.io') => {
    const id = randomUUID();
    await db.account.create({
      data: { id, tenantId, email, passwordHash: 'x', status: 'active', emailVerified: true },
    });
    return id;
  };

  beforeEach(async () => {
    await resetDatabase(db);
  });
  afterAll(async () => {
    await db.$disconnect();
  });

  it('seeds the purpose catalogue on first read', async () => {
    const list = await consent.listPurposes(randomUUID());
    expect(list.map((p) => p.key).sort()).toEqual([
      'account_essentials',
      'analytics',
      'contact_details',
      'date_of_birth',
      'marketing',
      'third_party_sharing',
    ]);
  });

  it('grant then withdraw is append-only and latest-wins (FR-002/004)', async () => {
    const tenantId = randomUUID();
    const subjectId = await seedAccount(tenantId);
    await consent.record(tenantId, subjectId, 'marketing', true, { ip: '1.1.1.1' });
    expect(await consent.isGranted(tenantId, subjectId, 'marketing')).toBe(true);

    await consent.record(tenantId, subjectId, 'marketing', false, {});
    expect(await consent.isGranted(tenantId, subjectId, 'marketing')).toBe(false);

    const mine = await consent.listMine(tenantId, subjectId);
    expect(mine.history).toHaveLength(2); // both the grant and the withdrawal survive
    expect(mine.status.find((s) => s.purpose === 'marketing')?.granted).toBe(false);
  });

  it('rejects unknown purposes and withdrawing what was never granted', async () => {
    const tenantId = randomUUID();
    const subjectId = await seedAccount(tenantId);
    await expect(consent.record(tenantId, subjectId, 'nope', true, {})).rejects.toBeInstanceOf(
      UnknownPurposeError,
    );
    await expect(
      consent.record(tenantId, subjectId, 'analytics', false, {}),
    ).rejects.toBeInstanceOf(NothingToWithdrawError);
  });

  it('export gathers consent + account data into one copy (FR-007)', async () => {
    const tenantId = randomUUID();
    const subjectId = await seedAccount(tenantId, 'export@x.io');
    await consent.record(tenantId, subjectId, 'analytics', true, {});

    const ex = await rights.requestExport(tenantId, subjectId);
    expect(ex.status).toBe('completed');
    const result = ex.result as { sources: { account: { email: string }; consent: unknown[] } };
    expect(result.sources.account.email).toBe('export@x.io');
    expect(result.sources.consent).toHaveLength(1);

    // tenant isolation: another org cannot read this export
    await expect(rights.getExport(randomUUID(), subjectId, ex.id)).rejects.toThrow();
  });

  it('erasure crypto-shreds + pseudonymizes while preserving consent history (FR-008)', async () => {
    const tenantId = randomUUID();
    const subjectId = await seedAccount(tenantId, 'erase@x.io');
    await consent.record(tenantId, subjectId, 'marketing', true, {});
    await consent.record(tenantId, subjectId, 'marketing', false, {});

    const er = await rights.requestErasure(tenantId, subjectId);
    expect(er.status).toBe('completed');
    expect(await shred.isErased(tenantId, subjectId)).toBe(true);

    const acct = await db.account.findFirst({ where: { id: subjectId } });
    expect(acct?.email).toContain('erased+');
    expect(acct?.deletedAt).not.toBeNull();

    // the append-only consent ledger is preserved
    expect(await db.consentRecord.count({ where: { subjectId } })).toBe(2);

    // further consent + a fresh export are refused for an erased subject
    await expect(consent.record(tenantId, subjectId, 'analytics', true, {})).rejects.toBeInstanceOf(
      SubjectErasedError,
    );
    await expect(rights.requestExport(tenantId, subjectId)).rejects.toBeInstanceOf(
      SubjectErasedError,
    );
  });

  it('a repeated erasure request is idempotent (one open request per subject)', async () => {
    const tenantId = randomUUID();
    const subjectId = await seedAccount(tenantId, 'idem@x.io');
    const first = await rights.requestErasure(tenantId, subjectId);
    const second = await rights.requestErasure(tenantId, subjectId);
    expect(second.id).toBe(first.id);
  });

  it('erasure scrubs the cleartext snapshot from prior exports (FR-008)', async () => {
    const tenantId = randomUUID();
    const subjectId = await seedAccount(tenantId, 'scrub@x.io');
    await consent.record(tenantId, subjectId, 'analytics', true, {});
    const ex = await rights.requestExport(tenantId, subjectId);
    expect((ex.result as { sources: { account: { email: string } } }).sources.account.email).toBe(
      'scrub@x.io',
    );

    await rights.requestErasure(tenantId, subjectId);

    const after = await rights.getExport(tenantId, subjectId, ex.id);
    expect(after.result).toBeUndefined(); // the cleartext PII snapshot is gone
    const row = await db.dataExportRequest.findFirst({ where: { id: ex.id } });
    expect(row?.result).toBeNull();
  });

  it('an erased subject is not-consented even though the ledger preserves the grant', async () => {
    const tenantId = randomUUID();
    const subjectId = await seedAccount(tenantId, 'gate@x.io');
    await consent.record(tenantId, subjectId, 'marketing', true, {});
    expect(await consent.isGranted(tenantId, subjectId, 'marketing')).toBe(true);

    await rights.requestErasure(tenantId, subjectId);

    expect(await consent.isGranted(tenantId, subjectId, 'marketing')).toBe(false);
    expect(await db.consentRecord.count({ where: { subjectId } })).toBeGreaterThan(0); // preserved
  });

  it('a failed erasure can be retried to completion (no permanently half-erased subject)', async () => {
    const tenantId = randomUUID();
    const subjectId = await seedAccount(tenantId, 'retry@x.io');
    const boom: SubjectDataEraser = {
      erase: async () => {
        throw new Error('boom');
      },
    };
    const failingRegistry = new SubjectDataRegistry();
    failingRegistry.registerEraser(boom);
    const failingExecutor = new ErasureExecutor(erasuresRepo, shred, failingRegistry, audit, clock);
    const failingRights = new DataRightsService(
      exportsRepo,
      erasuresRepo,
      shred,
      ids,
      clock,
      audit,
      fulfiller,
      failingExecutor,
    );

    const first = await failingRights.requestErasure(tenantId, subjectId);
    expect(first.status).toBe('failed');

    const retried = await rights.requestErasure(tenantId, subjectId); // healthy erasers resume same row
    expect(retried.id).toBe(first.id);
    expect(retried.status).toBe('completed');
    const acct = await db.account.findFirst({ where: { id: subjectId } });
    expect(acct?.email).toContain('erased+');
  });
});
