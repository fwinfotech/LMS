import { randomUUID } from 'node:crypto';

import { createTestClient, hasTestDb, resetDatabase } from '@repo/database/testing';
import type { AuditRecordPort } from '@repo/shared-kernel';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import { BillingSubjectDataAdapter } from '../billing/infrastructure/billing-subject-data.adapter';
import { CalendarSubjectDataAdapter } from '../calendar/infrastructure/calendar-subject-data.adapter';
import { CertificatesSubjectDataAdapter } from '../certificates/infrastructure/certificates-subject-data.adapter';
import { ConsentService } from '../consent/application/consent.service';
import { DataRightsService } from '../consent/application/data-rights.service';
import { ErasureExecutor } from '../consent/application/erasure-executor.service';
import { ExportFulfiller } from '../consent/application/export-fulfiller.service';
import { SubjectDataRegistry } from '../consent/application/subject-data.registry';
import { AccountPiiAdapter } from '../consent/infrastructure/account-pii.adapter';
import { ConsentDataProvider } from '../consent/infrastructure/consent-data.provider';
import { CryptoShredService } from '../consent/infrastructure/crypto-shred.service';
import {
  ConsentLedgerEraser,
  ExportArtifactEraser,
} from '../consent/infrastructure/export-artifact.eraser';
import {
  PrismaConsentLedger,
  PrismaConsentPurposeRepository,
  PrismaDataExportRepository,
  PrismaErasureRepository,
} from '../consent/infrastructure/prisma-consent.repository';
import { ContentStandardsPiiAdapter } from '../content-standards/infrastructure/content-standards-pii.adapter';
import { DiscussionsSubjectDataAdapter } from '../discussions/infrastructure/discussions-subject-data.adapter';
import { EnrollmentsSubjectDataAdapter } from '../enrollments/infrastructure/enrollments-subject-data.adapter';
import { GamificationSubjectDataAdapter } from '../gamification/infrastructure/gamification-subject-data.adapter';
import { GradingSubjectDataAdapter } from '../grading/infrastructure/grading-subject-data.adapter';
import { IntegrityPiiAdapter } from '../integrity/infrastructure/integrity-pii.adapter';
import { PrismaLegalHoldRepository } from '../legal-hold/infrastructure/prisma-legal-hold.repository';
import { LiveSessionsPiiAdapter } from '../live-sessions/infrastructure/live-sessions-pii.adapter';
import { NotificationsPiiAdapter } from '../notifications/infrastructure/notifications-pii.adapter';
import { ProgressSubjectDataAdapter } from '../progress/infrastructure/progress-subject-data.adapter';
import { ReviewsPiiAdapter } from '../reviews/infrastructure/reviews-pii.adapter';
import { SubmissionsSubjectDataAdapter } from '../submissions/infrastructure/submissions-subject-data.adapter';
import { InvitationPiiAdapter } from '../users/infrastructure/invitation-pii.adapter';
import { checkCompleteness } from './domain/check-completeness';
import { subjectPseudonym } from './domain/erased-subject-reference';
import {
  PERSONAL_DATA_EXEMPTIONS,
  PERSONAL_DATA_STORES,
  type StoreKey,
} from './domain/personal-data-stores';
import { PrismaErasedSubjectReferenceRepository } from './infrastructure/prisma-erased-subject-reference.repository';

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;

const ids = { uuid: () => randomUUID() };
const clock = { now: () => new Date() };
const audit: AuditRecordPort = { record: async () => {} };

/**
 * Build the registry exactly as the live modules do at `onModuleInit`: one provider + eraser per
 * personal-data store, plus the preserving consent-ledger eraser and the export-artifact scrubber. This
 * is the same set the boot-time completeness assertion checks; here it is asserted as a safety gate.
 */
const buildFullyRegisteredRegistry = (): SubjectDataRegistry => {
  const ledger = new PrismaConsentLedger();
  const exportsRepo = new PrismaDataExportRepository();
  const registry = new SubjectDataRegistry();

  // consent_ledger (provider) + user_profile (account PII)
  registry.registerProvider(new ConsentDataProvider(ledger));
  const accountPii = new AccountPiiAdapter();
  registry.registerProvider(accountPii);
  registry.registerEraser(accountPii);
  registry.registerEraser(new ExportArtifactEraser(exportsRepo)); // user_profile (export snapshot)
  registry.registerEraser(new ConsentLedgerEraser()); // consent_ledger (preserving no-op)

  // Every downstream PII-holding feature's adapter (provider + eraser), as its module registers it.
  const adapters = [
    new EnrollmentsSubjectDataAdapter(),
    new SubmissionsSubjectDataAdapter(),
    new GradingSubjectDataAdapter(),
    new CertificatesSubjectDataAdapter(),
    new DiscussionsSubjectDataAdapter(),
    new ProgressSubjectDataAdapter(),
    new GamificationSubjectDataAdapter(),
    new BillingSubjectDataAdapter(),
    new CalendarSubjectDataAdapter(),
    new InvitationPiiAdapter(),
    new NotificationsPiiAdapter(),
    new ReviewsPiiAdapter(),
    new IntegrityPiiAdapter(),
    new LiveSessionsPiiAdapter(),
    new ContentStandardsPiiAdapter(),
  ];
  for (const a of adapters) {
    registry.registerProvider(a);
    registry.registerEraser(a);
  }
  return registry;
};

describe('037 data-rights erasure-completeness safety invariants (Art. VI/II/VII)', () => {
  it('ERASURE-COMPLETENESS: every manifest personal-data store has a registered provider+eraser or a declared exemption', () => {
    const registry = buildFullyRegisteredRegistry();
    const report = checkCompleteness(
      PERSONAL_DATA_STORES,
      registry.registeredProviderKeys(),
      registry.registeredEraserKeys(),
      PERSONAL_DATA_EXEMPTIONS,
    );
    // Fail-closed: nothing uncovered, no orphan exemptions — the boot assertion that gates production.
    expect(report.uncovered).toEqual([]);
    expect(report.orphanExemptions).toEqual([]);
    expect(report.ok).toBe(true);
    // Every manifest key is accounted for as covered or exempt — none silently dropped.
    const accountedFor = new Set<StoreKey>([...report.covered, ...report.exempt]);
    for (const store of PERSONAL_DATA_STORES) {
      expect(accountedFor.has(store.key)).toBe(true);
    }
  });

  it('ERASURE-COMPLETENESS: a manifest store with no registered eraser FAILS the gate and is named (fail-closed, SC-003)', () => {
    const registry = buildFullyRegisteredRegistry();
    // Model a feature that was added to the manifest but forgot to register its provider/eraser: drop
    // `billing` from the registered keys while keeping it in the manifest — the gate must fail closed.
    const providerKeys = registry.registeredProviderKeys().filter((k) => k !== 'billing');
    const eraserKeys = registry.registeredEraserKeys().filter((k) => k !== 'billing');
    const gapReport = checkCompleteness(
      PERSONAL_DATA_STORES,
      providerKeys,
      eraserKeys,
      PERSONAL_DATA_EXEMPTIONS,
    );
    expect(gapReport.ok).toBe(false);
    expect(gapReport.uncovered).toContain('billing'); // the uncovered store is named, not silently dropped
  });
});

describe.skipIf(!hasTestDb)(
  '037 data-rights erasure-completeness DB invariants (Art. VI/II/VII)',
  () => {
    const db = createTestClient();

    const exportsRepo = new PrismaDataExportRepository();
    const erasuresRepo = new PrismaErasureRepository();
    const shred = new CryptoShredService();
    const ledger = new PrismaConsentLedger();
    const holdsRepo = new PrismaLegalHoldRepository();
    const references = new PrismaErasedSubjectReferenceRepository();

    const accountPii = new AccountPiiAdapter();
    const registry = new SubjectDataRegistry();
    registry.registerProvider(new ConsentDataProvider(ledger));
    registry.registerProvider(accountPii);
    registry.registerEraser(accountPii);
    registry.registerEraser(new ExportArtifactEraser(exportsRepo));
    registry.registerEraser(new ConsentLedgerEraser());

    const consent = new ConsentService(
      ledger,
      new PrismaConsentPurposeRepository(),
      shred,
      ids,
      clock,
      audit,
    );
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

    const seedAccount = async (tenantId: string, email: string) => {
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

    it('NO-CLEARTEXT-AFTER-ERASURE: a produced export copy AND an in-flight export are both scrubbed/cancelled before erasure completes (FR-008/015)', async () => {
      const tenantId = randomUUID();
      const subjectId = await seedAccount(tenantId, 'nocleartext@x.io');
      await consent.record(tenantId, subjectId, 'analytics', true, {});

      // (a) a PRIOR, produced export carries cleartext PII.
      const done = await rights.requestExport(tenantId, subjectId);
      await fulfiller.fulfill(tenantId, done.id);
      const produced = await db.dataExportRequest.findFirst({ where: { id: done.id } });
      expect(JSON.stringify(produced?.result)).toContain('nocleartext@x.io');

      // (b) an IN-FLIGHT export request for the same subject (pending, not yet fulfilled). The request
      // path coalesces, so seed a second pending row directly to model a concurrent in-flight export.
      const inflightId = randomUUID();
      await db.dataExportRequest.create({
        data: { id: inflightId, tenantId, subjectId, status: 'pending' },
      });

      // Erasure: cancels the in-flight export and scrubs every produced copy before completing.
      const er = await rights.requestErasure(tenantId, subjectId);
      await executor.execute(tenantId, er.id);
      expect((await rights.getErasure(tenantId, subjectId, er.id)).status).toBe('completed');

      const after = await db.dataExportRequest.findMany({ where: { tenantId, subjectId } });
      for (const row of after) {
        expect(row.result).toBeNull(); // no cleartext snapshot survives anywhere
      }
      const inflight = after.find((r) => r.id === inflightId);
      expect(inflight?.status).toBe('cancelled'); // the in-flight copy was cancelled, not produced
      expect(await shred.isErased(tenantId, subjectId)).toBe(true);
    });

    it('LEGAL-HOLD-BLOCKS-ERASURE: an erasure for a subject under an active hold is suspended (held), never carried out (FR-010)', async () => {
      const tenantId = randomUUID();
      const subjectId = await seedAccount(tenantId, 'held@x.io');
      await consent.record(tenantId, subjectId, 'marketing', true, {});

      // place an active hold
      await holdsRepo.place({
        id: randomUUID(),
        tenantId,
        subjectId,
        reason: 'litigation',
        placedById: randomUUID(),
        placedAt: new Date(),
      });

      const er = await rights.requestErasure(tenantId, subjectId);
      // Even if the worker dispatches the job, the executor re-checks the hold and re-suspends.
      await executor.execute(tenantId, er.id);

      const view = await rights.getErasure(tenantId, subjectId, er.id);
      expect(view.status).toBe('held');
      // The erasure was NOT carried out: the account is untouched and the key survives.
      const acct = await db.account.findFirst({ where: { id: subjectId } });
      expect(acct?.email).toBe('held@x.io');
      expect(acct?.deletedAt).toBeNull();
      expect(await shred.isErased(tenantId, subjectId)).toBe(false);

      // When the hold is lifted and the request resumed, the erasure proceeds to completion (FR-011).
      const active = await holdsRepo.findActiveForSubject(tenantId, subjectId);
      await holdsRepo.lift(tenantId, active!.id, randomUUID(), new Date());
      await erasuresRepo.resume(tenantId, er.id);
      await executor.execute(tenantId, er.id);
      expect((await rights.getErasure(tenantId, subjectId, er.id)).status).toBe('completed');
      expect(await shred.isErased(tenantId, subjectId)).toBe(true);
    });

    it('AUDIT-CHAIN-PRESERVED: erasure resolves the subject to a stable pseudonym on read and never deletes append-only rows (FR-008/009)', async () => {
      const tenantId = randomUUID();
      const subjectId = await seedAccount(tenantId, 'auditchain@x.io');
      await consent.record(tenantId, subjectId, 'marketing', true, {});
      await consent.record(tenantId, subjectId, 'marketing', false, {});
      const ledgerCountBefore = await db.consentRecord.count({ where: { tenantId, subjectId } });
      expect(ledgerCountBefore).toBe(2);

      const er = await rights.requestErasure(tenantId, subjectId);
      await executor.execute(tenantId, er.id);

      // (1) the append-only consent/compliance rows are preserved, not deleted.
      expect(await db.consentRecord.count({ where: { tenantId, subjectId } })).toBe(
        ledgerCountBefore,
      );

      // (2) the subject resolves to a STABLE anonymous pseudonym — the identity never resurfaces.
      const resolved = await references.resolve(tenantId, [subjectId]);
      expect(resolved.get(subjectId)).toBe(subjectPseudonym(tenantId, subjectId));
      // stable across re-derivation
      expect(subjectPseudonym(tenantId, subjectId)).toBe(subjectPseudonym(tenantId, subjectId));
      // one-way: the original id is not recoverable from the pseudonym
      expect(resolved.get(subjectId)).not.toContain(subjectId);

      // (3) the consent ledger itself is append-only — a DELETE is rejected at the DB (never erased).
      const row = await db.consentRecord.findFirst({ where: { tenantId, subjectId } });
      await expect(
        db.$executeRawUnsafe(`DELETE FROM "consent_record" WHERE id = '${row!.id}'`),
      ).rejects.toThrow(/append-only/);
    });
  },
);
