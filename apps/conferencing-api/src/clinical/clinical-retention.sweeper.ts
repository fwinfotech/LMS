import { Inject, Injectable } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import type { PrismaClient } from '@repo/conferencing-db';
import { Prisma } from '@repo/conferencing-db';
import { correlationId } from '@repo/conferencing-domain';
import { Logger } from 'nestjs-pino';

import { AuditRecorder } from '../audit/audit-recorder.service.js';
import { ClinicalEvents } from '../audit/clinical-events.js';
import { API_ENV, type ApiEnv } from '../config/env.js';
import { PRISMA } from '../database/database.module.js';
import { OBJECT_STORAGE_PORT, type ObjectStoragePort } from '../recording/object-storage.port.js';

/**
 * Feature 035 — the server-authoritative, idempotent clinical-record retention delete sweep
 * (US6, Article X — mirrors 008/033's retention sweepers EXACTLY). Every minute (when
 * CLINICAL_RETENTION_SWEEP_ENABLED) claim due records (status=ACTIVE AND retentionDueAt <= now
 * AND legalHold=false) with FOR UPDATE SKIP LOCKED in bounded batches, and for each: delete EVERY
 * version's encrypted body blob via ObjectStoragePort.delete (idempotent — a missing key is a
 * no-op), then a GUARDED updateMany flipping ACTIVE → RETENTION_DELETED (the EXACTLY-ONCE
 * primitive — a re-run/overlapping tick finds the row no longer ACTIVE-due and skips it).
 *
 * The records, the APPEND-ONLY ClinicalNoteVersion rows (INCLUDING their contentHash), and the
 * APPEND-ONLY ClinicalAccessEvent ledger are NEVER touched (FR-009/INV-5) — only the OBJECT-STORE
 * blobs are deleted, the evidence survives. A version blob is APPEND-ONLY at the DB level (no
 * UPDATE), so the storageKey column stays as a dangling reference; the blob is gone, so a later
 * read returns CLINICAL_BODY_UNAVAILABLE. A due+held record observed by the sweeper is LOGGED as
 * legal_hold_suppressed (the hold delays, never cancels) without deletion. Exposes
 * sweepDueClinicalRecords() so tests run it deterministically (no @Cron wait). Uses the RAW
 * global client scoping by organizationId (the sweeper precedent — it runs outside any request).
 */
@Injectable()
export class ClinicalRetentionSweeper {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(API_ENV) private readonly env: ApiEnv,
    @Inject(OBJECT_STORAGE_PORT) private readonly storage: ObjectStoragePort,
    private readonly audit: AuditRecorder,
    private readonly logger: Logger,
  ) {}

  @Cron(CronExpression.EVERY_MINUTE)
  async scheduledSweep(): Promise<void> {
    if (!this.env.clinicalRetentionSweepEnabled) return;
    await this.sweepDueClinicalRecords();
  }

  /** Directly-invocable sweep (tests call this, no tick wait). Returns the count deleted. */
  async sweepDueClinicalRecords(batchSize = 200): Promise<number> {
    const ranAt = new Date();
    let deleted = 0;
    let suppressed = 0;

    // First: log + count due+held records the sweeper observes (the hold suppression —
    // delays, never cancels). The claim below excludes them.
    const held = await this.prisma.clinicalRecord.findMany({
      where: {
        status: 'ACTIVE',
        legalHold: true,
        retentionDueAt: { not: null, lte: ranAt },
      },
      select: { id: true, organizationId: true },
      take: batchSize,
    });
    for (const row of held) {
      const cid = correlationId();
      await this.audit.record(
        ClinicalEvents.legalHoldSuppressed({
          organizationId: row.organizationId,
          recordId: row.id,
          correlationId: cid,
        }),
      );
      await this.appendEvent(row.id, row.organizationId, 'LEGAL_HOLD_SUPPRESSED', cid);
      suppressed += 1;
    }

    // Claim due rows with SKIP LOCKED so overlapping ticks never double-handle a row.
    const due = await this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<{ id: string }[]>(
        Prisma.sql`SELECT "id" FROM "clinical_record"
          WHERE "status" = 'ACTIVE'
            AND "legalHold" = false
            AND "retentionDueAt" IS NOT NULL
            AND "retentionDueAt" <= ${ranAt}
          ORDER BY "retentionDueAt" ASC
          LIMIT ${batchSize}
          FOR UPDATE SKIP LOCKED`,
      );
      return rows.map((r) => r.id);
    });

    for (const recordId of due) {
      const record = await this.prisma.clinicalRecord.findUnique({
        where: { id: recordId },
      });
      if (record === null || record.status !== 'ACTIVE') continue;

      // Delete EVERY version's encrypted body blob (idempotent — a missing key is a no-op).
      // The version rows (incl. their contentHash) + the access ledger SURVIVE (FR-009/INV-5).
      const versions = await this.prisma.clinicalNoteVersion.findMany({
        where: { recordId, storageKey: { not: null } },
        select: { id: true, storageKey: true, contentHash: true },
      });
      for (const version of versions) {
        if (version.storageKey !== null) {
          await this.storage.delete({ key: version.storageKey });
        }
      }

      // The EXACTLY-ONCE guarded transition: only a still-ACTIVE row is flipped. The records +
      // the contentHash + the append-only ledgers SURVIVE (FR-009).
      const result = await this.prisma.clinicalRecord.updateMany({
        where: { id: recordId, status: 'ACTIVE' },
        data: { status: 'RETENTION_DELETED' },
      });
      if (result.count !== 1) continue; // someone else handled it — idempotent no-op

      deleted += 1;
      const cid = correlationId();
      // One retention_deleted audit per record (carrying the current version's contentHash,
      // which SURVIVES the blob deletion); the append-only ledger records the record-level event.
      const current =
        record.currentVersionId !== null
          ? versions.find((v) => v.id === record.currentVersionId)
          : versions[0];
      await this.audit.record(
        ClinicalEvents.retentionDeleted({
          organizationId: record.organizationId,
          recordId,
          versionId: current?.id ?? recordId,
          contentHash: current?.contentHash ?? '',
          correlationId: cid,
        }),
      );
      await this.appendEvent(recordId, record.organizationId, 'RETENTION_DELETED', cid, {
        versionId: current?.id ?? null,
        contentHash: current?.contentHash ?? null,
      });
    }

    this.logger.log(
      {
        sweeper: 'clinical-retention',
        ranAt: ranAt.toISOString(),
        recordsDeleted: deleted,
        recordsSuppressedByHold: suppressed,
      },
      'sweeper heartbeat',
    );
    return deleted;
  }

  private async appendEvent(
    recordId: string,
    organizationId: string,
    eventType: 'RETENTION_DELETED' | 'LEGAL_HOLD_SUPPRESSED',
    cid: string,
    extra: { versionId?: string | null; contentHash?: string | null } = {},
  ): Promise<void> {
    await this.prisma.clinicalAccessEvent.create({
      data: {
        organizationId,
        recordId,
        ...(extra.versionId !== undefined && extra.versionId !== null
          ? { versionId: extra.versionId }
          : {}),
        eventType,
        actorType: 'SYSTEM',
        ...(eventType === 'RETENTION_DELETED'
          ? { reason: 'RETENTION_EXPIRY' }
          : { reason: 'legal_hold' }),
        ...(extra.contentHash !== undefined && extra.contentHash !== null
          ? { contentHash: extra.contentHash }
          : {}),
        correlationId: cid,
      },
    });
  }
}
