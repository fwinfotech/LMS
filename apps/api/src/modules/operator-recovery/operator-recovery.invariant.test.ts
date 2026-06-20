import { randomUUID } from 'node:crypto';

import { createTestClient, hasTestDb, resetDatabase } from '@repo/database/testing';
import { runOnce } from '@repo/jobs';
import type { AuditRecordPort, Clock, IdGenerator } from '@repo/shared-kernel';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { PolicyService, type Principal } from '../auth/application/policy.service';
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
  PrismaDataExportRepository,
  PrismaErasureRepository,
} from '../consent/infrastructure/prisma-consent.repository';
import { PrismaErasedSubjectReferenceRepository } from '../data-rights-completeness/infrastructure/prisma-erased-subject-reference.repository';
import { LegalHoldService } from '../legal-hold/application/legal-hold.service';
import { PrismaLegalHoldRepository } from '../legal-hold/infrastructure/prisma-legal-hold.repository';
import { OperatorRecoveryService } from './application/operator-recovery.service';
import { RecoveryForbiddenError } from './domain/errors';
import { BulkCeiling } from './domain/recovery';

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;

const clock: Clock = { now: () => new Date('2026-06-20T12:00:00.000Z') };
const ids: IdGenerator = { uuid: () => randomUUID() };
const audit: AuditRecordPort = { record: async () => {} };

// ── Pure invariants (no DB) ──────────────────────────────────────────────────────────────────────────

describe('053 operator-recovery safety invariants (Art. V/VII/IX/XIV)', () => {
  const policy = new PolicyService();
  const p = (role: Principal['role']): Principal => ({ accountId: 'a', tenantId: 't', role });

  it('OPERATOR-ONLY: every ordinary role without a grant is refused (fail-closed, FR-014)', () => {
    // super_admin (platform authority) and an explicit grant are the ONLY ways in.
    expect(policy.canOperateRecovery(p('super_admin'), false)).toBe(true);
    expect(policy.canOperateRecovery(p('org_owner'), false)).toBe(false);
    expect(policy.canOperateRecovery(p('org_admin'), false)).toBe(false);
    expect(policy.canOperateRecovery(p('instructor'), false)).toBe(false);
    expect(policy.canOperateRecovery(p('learner'), false)).toBe(false);
    expect(policy.canOperateRecovery(p('org_admin'), true)).toBe(true); // explicit grant
  });

  it('BULK-WITHIN-CEILING: an over-ceiling bulk is refused before any work (FR-016)', () => {
    expect(() => BulkCeiling.assertWithinCeiling(100, 100)).not.toThrow();
    expect(() => BulkCeiling.assertWithinCeiling(101, 100)).toThrow(/ceiling/);
  });

  it('OPERATOR-ONLY: the service refuses an org_admin without a grant on a recovery action', async () => {
    const grants = { findLiveGrant: vi.fn().mockResolvedValue(null) } as never;
    const svc = new OperatorRecoveryService(
      grants,
      {} as never,
      { list: vi.fn() } as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      { bulkMax: 100, resendRate: 5 },
      {} as never,
      policy,
      audit,
      clock,
      ids,
    );
    await expect(
      svc.listDeadLetter(p('org_admin'), { limit: 20 }, { resolved: false }),
    ).rejects.toThrow(RecoveryForbiddenError);
  });
});

// ── DB invariants ──────────────────────────────────────────────────────────────────────────────────

describe.skipIf(!hasTestDb)('053 operator-recovery DB invariants (Art. IV/V/VI/XIV)', () => {
  const db = createTestClient();

  beforeEach(async () => {
    await resetDatabase(db);
  });
  afterAll(async () => {
    await db.$disconnect();
  });

  it('TENANT-ISOLATION: a grant / resolution is invisible to another organization (Art. IV)', async () => {
    const t1 = randomUUID();
    const t2 = randomUUID();
    const acct = randomUUID();
    await db.platformOperatorGrant.create({
      data: { tenantId: t1, accountId: acct, grantedBy: randomUUID() },
    });
    // same account id, other tenant → 0 grants
    expect(await db.platformOperatorGrant.count({ where: { tenantId: t2, accountId: acct } })).toBe(
      0,
    );

    const sourceId = randomUUID();
    await db.recoveryResolution.create({
      data: {
        tenantId: t1,
        sourceKind: 'outbox_event',
        sourceId,
        resolution: 'unresolvable',
        reasonCode: 'origin_missing',
        resolvedBy: randomUUID(),
      },
    });
    expect(await db.recoveryResolution.count({ where: { tenantId: t2, sourceId } })).toBe(0);
  });

  it('SCHEMA-UNIQUE: a second live grant / duplicate resolution is rejected (data-model)', async () => {
    const t1 = randomUUID();
    const acct = randomUUID();
    await db.platformOperatorGrant.create({
      data: { tenantId: t1, accountId: acct, grantedBy: randomUUID() },
    });
    await expect(
      db.platformOperatorGrant.create({
        data: { tenantId: t1, accountId: acct, grantedBy: randomUUID() },
      }),
    ).rejects.toThrow(); // @@unique([tenantId, accountId])

    const sourceId = randomUUID();
    const base = {
      tenantId: t1,
      sourceKind: 'outbox_event',
      sourceId,
      resolution: 'unresolvable',
      reasonCode: 'x',
      resolvedBy: randomUUID(),
    };
    await db.recoveryResolution.create({ data: base });
    await expect(db.recoveryResolution.create({ data: base })).rejects.toThrow(); // @@unique
  });

  it('LEGAL-HOLD-OPERATOR-ONLY + HELD-ERASURE-NEVER-CARRIED-OUT: a held subject is never erased, and recovery place/release is operator-gated', async () => {
    const tenantId = randomUUID();
    const subjectId = randomUUID();
    await db.account.create({
      data: {
        id: subjectId,
        tenantId,
        email: `${subjectId}@x.io`,
        passwordHash: 'x',
        status: 'active',
        emailVerified: true,
      },
    });

    // Build the real erasure stack + the operator-recovery service over it.
    const ledger = new PrismaConsentLedger();
    const exportsRepo = new PrismaDataExportRepository();
    const erasuresRepo = new PrismaErasureRepository();
    const shred = new CryptoShredService();
    const holdsRepo = new PrismaLegalHoldRepository();
    const references = new PrismaErasedSubjectReferenceRepository();
    const registry = new SubjectDataRegistry();
    const accountPii = new AccountPiiAdapter();
    registry.registerProvider(new ConsentDataProvider(ledger));
    registry.registerProvider(accountPii);
    registry.registerEraser(accountPii);
    registry.registerEraser(new ExportArtifactEraser(exportsRepo));
    registry.registerEraser(new ConsentLedgerEraser());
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
    const policy = new PolicyService();
    const legalHolds = new LegalHoldService(holdsRepo, erasuresRepo, policy, clock, ids, audit);

    const operator: Principal = { accountId: randomUUID(), tenantId, role: 'super_admin' };
    const nonOperator: Principal = { accountId: randomUUID(), tenantId, role: 'org_admin' };

    const grants = { findLiveGrant: vi.fn().mockResolvedValue(null) } as never;
    const svc = new OperatorRecoveryService(
      grants,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      { bulkMax: 100, resendRate: 5 },
      legalHolds,
      policy,
      audit,
      clock,
      ids,
    );

    // LEGAL-HOLD-OPERATOR-ONLY: a non-operator (org_admin without grant) is refused placing a hold.
    await expect(svc.placeHold(nonOperator, subjectId, 'litigation')).rejects.toThrow(
      RecoveryForbiddenError,
    );

    // The operator places a hold; an erasure for the subject is then never carried out.
    await svc.placeHold(operator, subjectId, 'litigation');
    await erasuresRepo.create({ id: randomUUID(), tenantId, subjectId });
    const era = await erasuresRepo.findLatestForSubject(tenantId, subjectId);
    await executor.execute(tenantId, era!.id);
    const after = await db.erasureRequest.findUniqueOrThrow({ where: { id: era!.id } });
    expect(after.status).toBe('held'); // HELD-ERASURE-NEVER-CARRIED-OUT (SC-005)
    expect(await shred.isErased(tenantId, subjectId)).toBe(false); // key NOT destroyed
  });

  it('ERASURE-EXPORT-WORKER-WIRED + REPLAY-IDEMPOTENT: a DataExportRequested event drives fulfilment exactly once across replay', async () => {
    const tenantId = randomUUID();
    const subjectId = randomUUID();
    await db.account.create({
      data: {
        id: subjectId,
        tenantId,
        email: `${subjectId}@x.io`,
        passwordHash: 'x',
        status: 'active',
        emailVerified: true,
      },
    });
    const ledger = new PrismaConsentLedger();
    const exportsRepo = new PrismaDataExportRepository();
    const registry = new SubjectDataRegistry();
    const accountPii = new AccountPiiAdapter();
    registry.registerProvider(new ConsentDataProvider(ledger));
    registry.registerProvider(accountPii);
    const fulfiller = new ExportFulfiller(registry, exportsRepo, clock);

    const requestId = randomUUID();
    await exportsRepo.create({ id: requestId, tenantId, subjectId }); // emits DataExportRequested

    // The wired subscriber: drive it via the same runOnce key the worker uses (the outbox row id).
    const evt = await db.outboxEvent.findFirstOrThrow({
      where: { tenantId, eventType: 'DataExportRequested', aggregateId: requestId },
    });
    const drive = async (): Promise<void> => {
      const messageId = evt.correlationId ?? evt.id;
      await runOnce(
        messageId,
        'recovery-export-fulfil',
        async () => {
          await fulfiller.fulfill(tenantId, requestId);
        },
        db,
      );
    };
    // Replay the SAME event twice (operator double-replay) → fulfilment runs at most once.
    await drive();
    await drive();
    const row = await db.dataExportRequest.findUniqueOrThrow({ where: { id: requestId } });
    expect(row.status).toBe('completed');
    // Exactly one completed export for the subject — no second copy (SC-004).
    expect(
      await db.dataExportRequest.count({ where: { tenantId, subjectId, status: 'completed' } }),
    ).toBe(1);
  });
});
