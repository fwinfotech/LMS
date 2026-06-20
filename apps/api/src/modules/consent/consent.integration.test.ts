import { randomUUID } from 'node:crypto';

import { createTestClient, hasTestDb, resetDatabase } from '@repo/database/testing';
import type { AuditRecordPort } from '@repo/shared-kernel';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import { subjectPseudonym } from '../data-rights-completeness/domain/erased-subject-reference';
import { PrismaErasedSubjectReferenceRepository } from '../data-rights-completeness/infrastructure/prisma-erased-subject-reference.repository';
import { PrismaLegalHoldRepository } from '../legal-hold/infrastructure/prisma-legal-hold.repository';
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
import { ConsentLedgerEraser, ExportArtifactEraser } from './infrastructure/export-artifact.eraser';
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
const exportEraser = new ExportArtifactEraser(exportsRepo);
const consentLedgerEraser = new ConsentLedgerEraser();
const holdsRepo = new PrismaLegalHoldRepository();
const references = new PrismaErasedSubjectReferenceRepository();
const ids = { uuid: () => randomUUID() };
const clock = { now: () => new Date() };
const audit: AuditRecordPort = { record: async () => {} };

const consent = new ConsentService(ledger, purposes, shred, ids, clock, audit);

// The full cross-feature registry (consent ledger + account PII + the export-artifact scrubber + the
// preserving consent-ledger eraser) used to drive export/erasure fulfilment.
const registry = new SubjectDataRegistry();
registry.registerProvider(consentData);
registry.registerProvider(accountPii);
registry.registerEraser(accountPii);
registry.registerEraser(exportEraser);
registry.registerEraser(consentLedgerEraser);

// Job-side fulfilment services (037: fulfilment is durable background work, off the request path). The
// request use case ACCEPTS (persists `pending` + emits the outbox event); the worker drives these. The
// tests below drive them directly to simulate the worker, preserving every safety property.
const fulfiller = new ExportFulfiller(registry, exportsRepo, clock);
const executor = new ErasureExecutor(
  erasuresRepo,
  exportsRepo,
  shred,
  registry,
  audit,
  clock,
  holdsRepo,
  references,
);
const rights = new DataRightsService(
  exportsRepo,
  erasuresRepo,
  shred,
  ids,
  clock,
  audit,
  holdsRepo,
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

  // The worker: drive export fulfilment for the just-accepted request and return the resulting view.
  const fulfillExport = async (tenantId: string, subjectId: string, id: string) => {
    await fulfiller.fulfill(tenantId, id);
    return rights.getExport(tenantId, subjectId, id);
  };
  // The worker: drive erasure fulfilment for the just-accepted request and return the resulting view.
  const runErasure = async (tenantId: string, subjectId: string) => {
    const accepted = await rights.requestErasure(tenantId, subjectId);
    await executor.execute(tenantId, accepted.id);
    return rights.getErasure(tenantId, subjectId, accepted.id);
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
      'live_recording',
      'marketing',
      'originality_external',
      'proctoring_capture',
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

    // 037: the request is accepted off the request path (`pending`); the worker assembles the copy.
    const accepted = await rights.requestExport(tenantId, subjectId);
    expect(accepted.status).toBe('pending');
    const ex = await fulfillExport(tenantId, subjectId, accepted.id);
    expect(ex.status).toBe('completed');
    const result = ex.result as { sources: { account: { email: string }; consent: unknown[] } };
    expect(result.sources.account.email).toBe('export@x.io');
    expect(result.sources.consent).toHaveLength(1);

    // tenant isolation: another org cannot read this export
    await expect(rights.getExport(randomUUID(), subjectId, accepted.id)).rejects.toThrow();
  });

  it('erasure crypto-shreds + pseudonymizes while preserving consent history (FR-008)', async () => {
    const tenantId = randomUUID();
    const subjectId = await seedAccount(tenantId, 'erase@x.io');
    await consent.record(tenantId, subjectId, 'marketing', true, {});
    await consent.record(tenantId, subjectId, 'marketing', false, {});

    const er = await runErasure(tenantId, subjectId);
    expect(er.status).toBe('completed');
    expect(await shred.isErased(tenantId, subjectId)).toBe(true);

    const acct = await db.account.findFirst({ where: { id: subjectId } });
    expect(acct?.email).toContain('erased+');
    expect(acct?.deletedAt).not.toBeNull();

    // the append-only consent ledger is preserved
    expect(await db.consentRecord.count({ where: { subjectId } })).toBe(2);

    // FR-009: the erased subject resolves to a stable anonymous reference in the audit/compliance trail
    const refs = await references.resolve(tenantId, [subjectId]);
    expect(refs.get(subjectId)).toBe(subjectPseudonym(tenantId, subjectId));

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

    // re-driving fulfilment for the same request completes it exactly once — no second copy, no re-erase
    await executor.execute(tenantId, first.id);
    await executor.execute(tenantId, first.id); // idempotent short-circuit on the already-completed row
    const after = await rights.getErasure(tenantId, subjectId, first.id);
    expect(after.status).toBe('completed');
    expect(
      await db.account.count({ where: { id: subjectId, email: { contains: 'erased+' } } }),
    ).toBe(1);
  });

  it('erasure scrubs the cleartext snapshot from prior exports (FR-008/015)', async () => {
    const tenantId = randomUUID();
    const subjectId = await seedAccount(tenantId, 'scrub@x.io');
    await consent.record(tenantId, subjectId, 'analytics', true, {});
    const accepted = await rights.requestExport(tenantId, subjectId);
    const ex = await fulfillExport(tenantId, subjectId, accepted.id);
    expect((ex.result as { sources: { account: { email: string } } }).sources.account.email).toBe(
      'scrub@x.io',
    );

    await runErasure(tenantId, subjectId);

    const after = await rights.getExport(tenantId, subjectId, accepted.id);
    expect(after.result).toBeUndefined(); // the cleartext PII snapshot is gone
    const row = await db.dataExportRequest.findFirst({ where: { id: accepted.id } });
    expect(row?.result).toBeNull();
  });

  it('an erased subject is not-consented even though the ledger preserves the grant', async () => {
    const tenantId = randomUUID();
    const subjectId = await seedAccount(tenantId, 'gate@x.io');
    await consent.record(tenantId, subjectId, 'marketing', true, {});
    expect(await consent.isGranted(tenantId, subjectId, 'marketing')).toBe(true);

    await runErasure(tenantId, subjectId);

    expect(await consent.isGranted(tenantId, subjectId, 'marketing')).toBe(false);
    expect(await db.consentRecord.count({ where: { subjectId } })).toBeGreaterThan(0); // preserved
  });

  it('a failed erasure can be retried to completion (no permanently half-erased subject)', async () => {
    const tenantId = randomUUID();
    const subjectId = await seedAccount(tenantId, 'retry@x.io');
    const boom: SubjectDataEraser = {
      storeKey: () => 'user_profile',
      erase: async () => {
        throw new Error('boom');
      },
    };
    const failingRegistry = new SubjectDataRegistry();
    failingRegistry.registerEraser(boom);
    const failingExecutor = new ErasureExecutor(
      erasuresRepo,
      exportsRepo,
      shred,
      failingRegistry,
      audit,
      clock,
      holdsRepo,
      references,
    );

    const first = await rights.requestErasure(tenantId, subjectId);
    await expect(failingExecutor.execute(tenantId, first.id)).rejects.toThrow('boom');
    expect((await rights.getErasure(tenantId, subjectId, first.id)).status).toBe('failed');

    // the healthy worker resumes the SAME request row to completion (retry-safe, exactly once)
    const retried = await rights.requestErasure(tenantId, subjectId);
    expect(retried.id).toBe(first.id);
    await executor.execute(tenantId, first.id);
    expect((await rights.getErasure(tenantId, subjectId, first.id)).status).toBe('completed');
    const acct = await db.account.findFirst({ where: { id: subjectId } });
    expect(acct?.email).toContain('erased+');
  });
});
