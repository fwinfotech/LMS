import { randomUUID } from 'node:crypto';

import { createTestClient, hasTestDb, resetDatabase } from '@repo/database/testing';
import { OutboxRepository, runOnce } from '@repo/jobs';
import type { AuditRecordPort } from '@repo/shared-kernel';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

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
  PrismaDataExportRepository,
  PrismaErasureRepository,
} from '../consent/infrastructure/prisma-consent.repository';
import { PrismaErasedSubjectReferenceRepository } from '../data-rights-completeness/infrastructure/prisma-erased-subject-reference.repository';
import { PrismaLegalHoldRepository } from '../legal-hold/infrastructure/prisma-legal-hold.repository';
import { PrismaOperatorGrantRepository } from './infrastructure/prisma-operator-grant.repository';
import { PrismaRecoveryResolutionRepository } from './infrastructure/prisma-recovery-resolution.repository';
import {
  PrismaDeadLetterSource,
  PrismaParkedDeliverySource,
  PrismaRecoverableRequestSource,
} from './infrastructure/prisma-recovery-sources';
import { PrismaReplayResendAdapter } from './infrastructure/prisma-replay-resend.adapter';

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;

const clock = { now: () => new Date('2026-06-20T12:00:00.000Z') };

const seedAccount = async (
  db: ReturnType<typeof createTestClient>,
  tenantId: string,
): Promise<string> => {
  const id = randomUUID();
  await db.account.create({
    data: {
      id,
      tenantId,
      email: `${id}@x.io`,
      passwordHash: 'x',
      status: 'active',
      emailVerified: true,
    },
  });
  return id;
};

const seedDeadEvent = async (
  db: ReturnType<typeof createTestClient>,
  tenantId: string,
  over: Partial<{ aggregateType: string; aggregateId: string; eventType: string }> = {},
): Promise<string> => {
  const row = await db.outboxEvent.create({
    data: {
      tenantId,
      aggregateType: over.aggregateType ?? 'Thing',
      aggregateId: over.aggregateId ?? randomUUID(),
      eventType: over.eventType ?? 'ThingHappened',
      payload: {},
      status: 'dead',
      attempts: 5,
      lastError: 'boom',
    },
  });
  return row.id;
};

const seedDeadDelivery = async (
  db: ReturnType<typeof createTestClient>,
  tenantId: string,
  endpointId: string,
): Promise<string> => {
  const row = await db.webhookDelivery.create({
    data: {
      tenantId,
      endpointId,
      eventType: 'evt',
      payload: { hello: 'world' },
      signature: 'sig-original',
      status: 'dead',
      attempts: 5,
      lastError: 'http 500',
    },
  });
  return row.id;
};

const seedEndpoint = async (
  db: ReturnType<typeof createTestClient>,
  tenantId: string,
): Promise<string> => {
  const row = await db.webhookEndpoint.create({
    data: { tenantId, url: 'https://partner.example/hook', secret: 's', eventTypes: ['evt'] },
  });
  return row.id;
};

describe.skipIf(!hasTestDb)('053 operator-recovery (integration)', () => {
  const db = createTestClient();
  const grants = new PrismaOperatorGrantRepository();
  const resolutions = new PrismaRecoveryResolutionRepository();
  const deadSource = new PrismaDeadLetterSource();
  const deliverySource = new PrismaParkedDeliverySource();
  const requestSource = new PrismaRecoverableRequestSource();
  const replayResend = new PrismaReplayResendAdapter(clock);

  beforeEach(async () => {
    await resetDatabase(db);
  });
  afterAll(async () => {
    await db.$disconnect();
  });

  // ── Grant repo ──────────────────────────────────────────────────────────────────────────────────

  it('operator grant: live lookup, revoke makes it non-live, cross-tenant isolation', async () => {
    const t1 = randomUUID();
    const t2 = randomUUID();
    const acct = randomUUID();
    const row = await grants.grant({
      id: randomUUID(),
      tenantId: t1,
      accountId: acct,
      grantedBy: randomUUID(),
      grantedAt: clock.now(),
    });
    expect(await grants.findLiveGrant(t1, acct)).not.toBeNull();
    // cross-tenant: same account id, other tenant → no grant
    expect(await grants.findLiveGrant(t2, acct)).toBeNull();
    await grants.revoke(t1, row.id, clock.now());
    expect(await grants.findLiveGrant(t1, acct)).toBeNull();
    expect(await grants.listActive(t1)).toHaveLength(0);
  });

  // ── Resolution repo ─────────────────────────────────────────────────────────────────────────────

  it('recovery resolution: persists, retained, duplicate is idempotent, cross-tenant isolation', async () => {
    const t1 = randomUUID();
    const sourceId = randomUUID();
    await resolutions.record({
      id: randomUUID(),
      tenantId: t1,
      sourceKind: 'outbox_event',
      sourceId,
      resolution: 'unresolvable',
      reasonCode: 'origin_missing',
      resolvedBy: randomUUID(),
      resolvedAt: clock.now(),
    });
    // duplicate (tenant, kind, id) keeps the first writer (no error)
    await resolutions.record({
      id: randomUUID(),
      tenantId: t1,
      sourceKind: 'outbox_event',
      sourceId,
      resolution: 'dismissed',
      reasonCode: 'other',
      resolvedBy: randomUUID(),
      resolvedAt: clock.now(),
    });
    const found = await resolutions.find(t1, 'outbox_event', sourceId);
    expect(found?.resolution).toBe('unresolvable'); // first writer wins, retained
    expect(await resolutions.find(randomUUID(), 'outbox_event', sourceId)).toBeNull(); // cross-tenant
  });

  // ── Read sources ────────────────────────────────────────────────────────────────────────────────

  it('dead-letter source returns only tenant dead rows; parked-delivery source omits payload/signature', async () => {
    const t1 = randomUUID();
    const t2 = randomUUID();
    await seedDeadEvent(db, t1);
    await seedDeadEvent(db, t2);
    // a non-dead row is not listed
    await db.outboxEvent.create({
      data: {
        tenantId: t1,
        aggregateType: 'A',
        aggregateId: randomUUID(),
        eventType: 'E',
        status: 'pending',
      },
    });
    const page = await deadSource.list(t1, { limit: 50 }, { resolved: false });
    expect(page.items).toHaveLength(1);
    expect(page.items[0]?.kind).toBe('event');

    const ep = await seedEndpoint(db, t1);
    await seedDeadDelivery(db, t1, ep);
    const dpage = await deliverySource.list(t1, { limit: 50 }, {});
    expect(dpage.items).toHaveLength(1);
    // The read model has no payload/signature keys (SC-003).
    expect(Object.keys(dpage.items[0]!)).not.toContain('payload');
    expect(Object.keys(dpage.items[0]!)).not.toContain('signature');
  });

  // ── Replay round-trip (INV-3 effectively-once) ────────────────────────────────────────────────────

  it('REPLAY-EFFECTIVELY-ONCE: a replayed event redelivered through runOnce applies its effect exactly once', async () => {
    const t1 = randomUUID();
    const id = await seedDeadEvent(db, t1, { eventType: 'CountMe' });

    // Replay = reset to pending/due-now. The existing relay would claim it; we simulate the relay's
    // dispatch + the subscriber's runOnce dedup (the worker stamps correlationId = row.id).
    let effectCount = 0;
    const driveRelayOnce = async (): Promise<void> => {
      const repo = new OutboxRepository(db);
      const claimed = await repo.claimBatch(10);
      for (const row of claimed) {
        const messageId = row.envelope.correlationId ?? row.id;
        await runOnce(
          messageId,
          'count-effect',
          async () => {
            effectCount += 1;
          },
          db,
        );
        await repo.markProcessed(row.id);
      }
    };

    // first replay
    expect(await replayResend.resetDeadEvent(t1, id)).toBe(true);
    await driveRelayOnce();
    expect(effectCount).toBe(1);

    // Simulate an accidental SECOND replay of a row that was in fact already processed: force the row
    // back to dead and replay again. The subscriber's runOnce (keyed on the row id) dedups, so the
    // underlying effect stays at exactly one (FR-003, INV-3 effectively-once).
    await db.outboxEvent.update({ where: { id }, data: { status: 'dead' } });
    expect(await replayResend.resetDeadEvent(t1, id)).toBe(true);
    await driveRelayOnce();
    expect(effectCount).toBe(1);

    // a non-dead / cross-tenant reset is a no-op
    expect(await replayResend.resetDeadEvent(randomUUID(), id)).toBe(false);
  });

  it('re-send preserves payload + signature verbatim and re-arms the delivery to pending', async () => {
    const t1 = randomUUID();
    const ep = await seedEndpoint(db, t1);
    const id = await seedDeadDelivery(db, t1, ep);
    const before = await db.webhookDelivery.findUniqueOrThrow({ where: { id } });

    expect(await replayResend.resetDeadDelivery(t1, id, 200)).toBe(true);
    const after = await db.webhookDelivery.findUniqueOrThrow({ where: { id } });
    expect(after.status).toBe('pending');
    expect(after.signature).toBe(before.signature); // origin proof unchanged (SC-003)
    expect(after.payload).toEqual(before.payload); // content unchanged
    // cross-tenant reset is a no-op
    expect(await replayResend.resetDeadDelivery(randomUUID(), id, 0)).toBe(false);
  });

  // ── THE 037 SEAM: event → wired subscriber runs the executor idempotently ─────────────────────────

  describe('ERASURE-EXPORT-WORKER-WIRED: DataExportRequested/ErasureRequested drive 037 fulfilment', () => {
    const ledger = new PrismaConsentLedger();
    const exportsRepo = new PrismaDataExportRepository();
    const erasuresRepo = new PrismaErasureRepository();
    const shred = new CryptoShredService();
    const holdsRepo = new PrismaLegalHoldRepository();
    const references = new PrismaErasedSubjectReferenceRepository();
    const idgen = { uuid: () => randomUUID() };
    const audit: AuditRecordPort = { record: async () => {} };

    const registry = new SubjectDataRegistry();
    const accountPii = new AccountPiiAdapter();
    registry.registerProvider(new ConsentDataProvider(ledger));
    registry.registerProvider(accountPii);
    registry.registerEraser(accountPii);
    registry.registerEraser(new ExportArtifactEraser(exportsRepo));
    registry.registerEraser(new ConsentLedgerEraser());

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
      idgen,
      clock,
      audit,
      holdsRepo,
    );

    // The wired subscriber driven exactly as RecoveryDataRightsWorker does in production: claim the
    // matching event(s) from the outbox and dispatch with `correlationId = row.id` (the fresh outbox row
    // id), so `runOnce`'s dedup key is per-emit — a redelivery of the SAME row is deduped, but a NEW
    // emit (e.g. resume re-emitting ErasureRequested) gets a fresh key and runs.
    const handleRequestEvent = async (
      eventType: string,
      tenantId: string,
      requestId: string,
    ): Promise<void> => {
      const rows = await db.outboxEvent.findMany({
        where: {
          tenantId,
          eventType,
          aggregateId: requestId,
          status: { in: ['pending', 'processed'] },
        },
        orderBy: { occurredAt: 'asc' },
      });
      for (const row of rows) {
        const messageId = row.correlationId ?? row.id; // worker stamps correlationId = row.id when absent
        const handler =
          eventType === 'DataExportRequested'
            ? 'recovery-export-fulfil'
            : 'recovery-erasure-execute';
        await runOnce(
          messageId,
          handler,
          async () => {
            if (eventType === 'DataExportRequested') {
              await fulfiller.fulfill(tenantId, requestId);
            } else {
              await executor.execute(tenantId, requestId);
            }
          },
          db,
        );
      }
    };

    it('DataExportRequested event → ExportFulfiller completes the export exactly once', async () => {
      const tenantId = randomUUID();
      const subjectId = await seedAccount(db, tenantId);
      const accepted = await rights.requestExport(tenantId, subjectId); // emits DataExportRequested

      // The event was appended to the outbox by requestExport — confirm the seam exists.
      const evt = await db.outboxEvent.findFirst({
        where: { tenantId, eventType: 'DataExportRequested' },
      });
      expect(evt).not.toBeNull();

      // Drive the subscriber twice (redelivery) — idempotent: completes once, no second copy.
      await handleRequestEvent('DataExportRequested', tenantId, accepted.id);
      await handleRequestEvent('DataExportRequested', tenantId, accepted.id);
      const row = await db.dataExportRequest.findUniqueOrThrow({ where: { id: accepted.id } });
      expect(row.status).toBe('completed');
      expect(row.completedAt).not.toBeNull();
    });

    it('ErasureRequested event → ErasureExecutor erases exactly once and destroys the key', async () => {
      const tenantId = randomUUID();
      const subjectId = await seedAccount(db, tenantId);
      const accepted = await rights.requestErasure(tenantId, subjectId); // emits ErasureRequested

      await handleRequestEvent('ErasureRequested', tenantId, accepted.id);
      await handleRequestEvent('ErasureRequested', tenantId, accepted.id); // redelivery
      const row = await db.erasureRequest.findUniqueOrThrow({ where: { id: accepted.id } });
      expect(row.status).toBe('completed');
      expect(await shred.isErased(tenantId, subjectId)).toBe(true);
    });

    it('HELD-ERASURE-NEVER-CARRIED-OUT: an active hold leaves the request held; releasing it completes it', async () => {
      const tenantId = randomUUID();
      const subjectId = await seedAccount(db, tenantId);
      // Place a hold BEFORE the erasure runs.
      await holdsRepo.place({
        id: randomUUID(),
        tenantId,
        subjectId,
        reason: 'litigation',
        placedById: randomUUID(),
        placedAt: clock.now(),
      });
      const accepted = await rights.requestErasure(tenantId, subjectId);
      await handleRequestEvent('ErasureRequested', tenantId, accepted.id);
      let row = await db.erasureRequest.findUniqueOrThrow({ where: { id: accepted.id } });
      expect(row.status).toBe('held'); // never carried out (SC-005)
      expect(await shred.isErased(tenantId, subjectId)).toBe(false); // key NOT destroyed

      // Release the hold → resume re-emits ErasureRequested; drive the subscriber → completes once.
      const active = await holdsRepo.findActiveForSubject(tenantId, subjectId);
      await holdsRepo.lift(tenantId, active!.id, randomUUID(), clock.now());
      await erasuresRepo.resume(tenantId, accepted.id);
      await handleRequestEvent('ErasureRequested', tenantId, accepted.id);
      row = await db.erasureRequest.findUniqueOrThrow({ where: { id: accepted.id } });
      expect(row.status).toBe('completed');
      expect(await shred.isErased(tenantId, subjectId)).toBe(true);
    });

    it('RETRY-EXACTLY-ONCE: retrying a set-aside (failed) export completes it once; double retry is a no-op', async () => {
      const tenantId = randomUUID();
      const subjectId = await seedAccount(db, tenantId);
      const accepted = await rights.requestExport(tenantId, subjectId);
      // Simulate a set-aside: mark it failed.
      await exportsRepo.fail(tenantId, accepted.id, 'transient', clock.now());
      let row = await db.dataExportRequest.findUniqueOrThrow({ where: { id: accepted.id } });
      expect(row.status).toBe('failed');

      // The retry path resumes the idempotent fulfiller inline (RequestRetryPort behaviour).
      await fulfiller.fulfill(tenantId, accepted.id);
      await fulfiller.fulfill(tenantId, accepted.id); // double retry → no-op (already completed)
      row = await db.dataExportRequest.findUniqueOrThrow({ where: { id: accepted.id } });
      expect(row.status).toBe('completed');
    });
  });

  // ── Recoverable-request source mapping ────────────────────────────────────────────────────────────

  it('recoverable-request source maps state and isolates tenant', async () => {
    const t1 = randomUUID();
    const t2 = randomUUID();
    const s1 = await seedAccount(db, t1);
    await db.dataExportRequest.create({ data: { tenantId: t1, subjectId: s1, status: 'failed' } });
    await db.erasureRequest.create({ data: { tenantId: t1, subjectId: s1, status: 'held' } });
    await db.dataExportRequest.create({
      data: { tenantId: t2, subjectId: randomUUID(), status: 'failed' },
    });

    const page = await requestSource.list(t1, { limit: 50 }, {});
    expect(page.items).toHaveLength(2);
    const states = page.items.map((r) => r.state).sort();
    expect(states).toEqual(['held', 'set_aside']);
  });
});
