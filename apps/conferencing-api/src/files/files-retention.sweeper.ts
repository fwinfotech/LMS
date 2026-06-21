import { Inject, Injectable } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import type { PrismaClient } from '@repo/conferencing-db';
import { Prisma } from '@repo/conferencing-db';
import { correlationId } from '@repo/conferencing-domain';
import { Logger } from 'nestjs-pino';

import { AuditRecorder } from '../audit/audit-recorder.service.js';
import { FileEvents } from '../audit/file-events.js';
import { API_ENV, type ApiEnv } from '../config/env.js';
import { PRISMA } from '../database/database.module.js';
import {
  FILE_OBJECT_STORAGE_PORT,
  type FileObjectStoragePort,
} from './file-object-storage.port.js';
import {
  FILE_RETENTION_POLICY_PORT,
  type FileRetentionPolicyPort,
} from './file-retention-policy.port.js';

/**
 * T055 — the server-authoritative, idempotent retention/expiry delete sweep honoring
 * legal hold (US5, Article X — mirrors 008's RecordingRetentionSweeper). Every minute
 * (when FILE_RETENTION_SWEEP_ENABLED) claim due files (lifecycleState=ACTIVE AND
 * (retentionDueAt <= now OR expiresAt <= now) AND legalHold=false) with FOR UPDATE
 * SKIP LOCKED in bounded batches, and for each: delete every version's blob via
 * FileObjectStoragePort.delete (idempotent — a missing key is a no-op), a GUARDED
 * updateMany flipping ACTIVE→EXPIRED_DELETED + nulling each version's
 * storageKey/sizeBytes + setting deletedAt/deletionReason (the EXACTLY-ONCE primitive
 * — a re-run/overlapping tick finds the row no longer ACTIVE-due and skips it), record
 * file.expired + file.deleted (SYSTEM) + the EXPIRED/DELETED FileAccessEvent. A
 * due+held file observed by the sweeper is LOGGED (the hold delays, never cancels —
 * FR-022) without deletion. The contentHash/lifecycle facts survive (only the
 * storageKey/sizeBytes null + the lifecycle flip). Exposes sweepDueFiles() so tests
 * run it deterministically (no @Cron wait).
 */
@Injectable()
export class FilesRetentionSweeper {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(API_ENV) private readonly env: ApiEnv,
    @Inject(FILE_OBJECT_STORAGE_PORT) private readonly storage: FileObjectStoragePort,
    @Inject(FILE_RETENTION_POLICY_PORT)
    private readonly retentionPolicy: FileRetentionPolicyPort,
    private readonly audit: AuditRecorder,
    private readonly logger: Logger,
  ) {}

  @Cron(CronExpression.EVERY_MINUTE)
  async scheduledSweep(): Promise<void> {
    if (!this.env.fileRetentionSweepEnabled) return;
    await this.sweepDueFiles();
  }

  /** Directly-invocable sweep (tests call this, no tick wait). Returns the count deleted. */
  async sweepDueFiles(batchSize = 200): Promise<number> {
    const ranAt = new Date();
    let deleted = 0;
    let suppressed = 0;

    // First: log + count due+held files the sweeper observes (the hold suppression —
    // delays, never cancels). The honor uses the LIVE policy hold (014 seam) so a hold
    // applied after finalize is respected even if the file row's legalHold is stale.
    const dueHeldOrActive = await this.prisma.file.findMany({
      where: {
        lifecycleState: 'ACTIVE',
        OR: [
          { retentionDueAt: { not: null, lte: ranAt } },
          { expiresAt: { not: null, lte: ranAt } },
        ],
      },
      select: { id: true, organizationId: true, legalHold: true },
      take: batchSize,
    });
    const heldIds = new Set<string>();
    for (const row of dueHeldOrActive) {
      const policy = await this.retentionPolicy.policyFor(row.id);
      if (row.legalHold || policy.legalHold) {
        heldIds.add(row.id);
        const cid = correlationId();
        this.logger.log(
          { sweeper: 'file-retention', fileId: row.id, suppressedByHold: true, correlationId: cid },
          'legal hold suppressed a due file deletion',
        );
        suppressed += 1;
      }
    }

    // Claim due rows with SKIP LOCKED so overlapping ticks never double-handle a row.
    const due = await this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<{ id: string }[]>(
        Prisma.sql`SELECT "id" FROM "File"
          WHERE "lifecycleState" = 'ACTIVE'
            AND "legalHold" = false
            AND (
              ("retentionDueAt" IS NOT NULL AND "retentionDueAt" <= ${ranAt})
              OR ("expiresAt" IS NOT NULL AND "expiresAt" <= ${ranAt})
            )
          ORDER BY "retentionDueAt" ASC NULLS LAST
          LIMIT ${batchSize}
          FOR UPDATE SKIP LOCKED`,
      );
      return rows.map((r) => r.id);
    });

    for (const fileId of due) {
      if (heldIds.has(fileId)) continue; // a live policy hold suppresses this file
      const file = await this.prisma.file.findUnique({ where: { id: fileId } });
      if (file === null || file.lifecycleState !== 'ACTIVE') continue;

      // Delete every version's blob (idempotent — a missing key is a no-op).
      const versions = await this.prisma.fileVersion.findMany({
        where: { fileId, storageKey: { not: null } },
        select: { id: true, storageKey: true },
      });
      for (const v of versions) {
        if (v.storageKey !== null) await this.storage.delete({ key: v.storageKey });
      }

      const deletionReason = this.reasonFor(file.retentionDueAt, file.expiresAt, ranAt);

      // The EXACTLY-ONCE guarded transition: only a still-ACTIVE row is flipped.
      const result = await this.prisma.file.updateMany({
        where: { id: fileId, lifecycleState: 'ACTIVE' },
        data: {
          lifecycleState: 'EXPIRED_DELETED',
          deletedAt: ranAt,
          deletionReason,
        },
      });
      if (result.count !== 1) continue; // someone else handled it — idempotent no-op

      // Null each version's storage ref + size (the record survives — proof it existed).
      await this.prisma.fileVersion.updateMany({
        where: { fileId, storageKey: { not: null } },
        data: { storageKey: null, sizeBytes: null },
      });

      deleted += 1;
      const cid = correlationId();
      await this.audit.record(
        FileEvents.expired({
          organizationId: file.organizationId,
          fileId,
          deletionReason,
          correlationId: cid,
        }),
      );
      await this.audit.record(
        FileEvents.deleted({
          organizationId: file.organizationId,
          fileId,
          deletionReason,
          correlationId: cid,
        }),
      );
      await this.appendSystemEvent(
        file.organizationId,
        fileId,
        file.meetingId,
        'EXPIRED',
        deletionReason,
        cid,
      );
      await this.appendSystemEvent(
        file.organizationId,
        fileId,
        file.meetingId,
        'DELETED',
        deletionReason,
        cid,
      );
    }

    this.logger.log(
      {
        sweeper: 'file-retention',
        ranAt: ranAt.toISOString(),
        filesDeleted: deleted,
        filesSuppressedByHold: suppressed,
      },
      'sweeper heartbeat',
    );
    return deleted;
  }

  private reasonFor(
    retentionDueAt: Date | null,
    expiresAt: Date | null,
    now: Date,
  ): 'RETENTION_EXPIRY' | 'FILE_EXPIRY' {
    // Prefer RETENTION_EXPIRY when the retention boundary is the driver; else the
    // file's own expiry.
    if (retentionDueAt !== null && retentionDueAt.getTime() <= now.getTime()) {
      // If the file's own expiry is the same boundary, it's a file expiry.
      if (
        expiresAt !== null &&
        expiresAt.getTime() <= now.getTime() &&
        expiresAt.getTime() === retentionDueAt.getTime()
      ) {
        return 'FILE_EXPIRY';
      }
      return 'RETENTION_EXPIRY';
    }
    return 'FILE_EXPIRY';
  }

  private async appendSystemEvent(
    organizationId: string,
    fileId: string,
    meetingId: string,
    eventType: 'EXPIRED' | 'DELETED',
    reason: string,
    cid: string,
  ): Promise<void> {
    await this.prisma.fileAccessEvent.create({
      data: {
        organizationId,
        fileId,
        meetingId,
        eventType,
        actorType: 'SYSTEM',
        reason,
        correlationId: cid,
      },
    });
  }
}
