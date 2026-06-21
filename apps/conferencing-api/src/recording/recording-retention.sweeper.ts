import { Inject, Injectable } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import type { PrismaClient } from '@repo/conferencing-db';
import { Prisma } from '@repo/conferencing-db';
import { correlationId } from '@repo/conferencing-domain';
import { Logger } from 'nestjs-pino';

import { AuditRecorder } from '../audit/audit-recorder.service.js';
import { RecordingEvents } from '../audit/recording-events.js';
import { API_ENV, type ApiEnv } from '../config/env.js';
import { PRISMA } from '../database/database.module.js';
import { OBJECT_STORAGE_PORT, type ObjectStoragePort } from './object-storage.port.js';

/**
 * T048 — the server-authoritative, idempotent retention delete sweep honoring legal
 * hold (US5, Article X — mirrors 006's ChatRetentionSweeper exactly). Every minute
 * (when RECORDING_RETENTION_SWEEP_ENABLED) claim due recordings (status=FINALIZED
 * AND retentionDueAt <= now AND legalHold=false) with FOR UPDATE SKIP LOCKED in
 * bounded batches, and for each: ObjectStoragePort.delete the media (idempotent — a
 * missing key is a no-op), a GUARDED updateMany flipping FINALIZED→DELETED_BY_RETENTION
 * + nulling storageKey/sizeBytes + setting deletedAt/deletionReason (the EXACTLY-ONCE
 * primitive — a re-run/overlapping tick finds the row no longer FINALIZED-due and
 * skips it), record recording.retention_deleted (SYSTEM) + the RETENTION_DELETED
 * lifecycle event. A due+held recording observed by the sweeper is LOGGED as
 * legal_hold_suppressed (the hold delays, never cancels — FR-021) without deletion.
 * The contentHash/lifecycle facts/custody are NEVER touched (FR-022). Exposes
 * sweepDueRecordings() so tests run it deterministically (no @Cron wait).
 */
@Injectable()
export class RecordingRetentionSweeper {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(API_ENV) private readonly env: ApiEnv,
    @Inject(OBJECT_STORAGE_PORT) private readonly storage: ObjectStoragePort,
    private readonly audit: AuditRecorder,
    private readonly logger: Logger,
  ) {}

  @Cron(CronExpression.EVERY_MINUTE)
  async scheduledSweep(): Promise<void> {
    if (!this.env.recordingRetentionSweepEnabled) return;
    await this.sweepDueRecordings();
  }

  /** Directly-invocable sweep (tests call this, no tick wait). Returns the count deleted. */
  async sweepDueRecordings(batchSize = 200): Promise<number> {
    const ranAt = new Date();
    let deleted = 0;
    let suppressed = 0;

    // First: log + count due+held recordings the sweeper observes (the hold
    // suppression — delays, never cancels). The claim below excludes them.
    const held = await this.prisma.recording.findMany({
      where: {
        status: 'FINALIZED',
        legalHold: true,
        retentionDueAt: { not: null, lte: ranAt },
      },
      select: { id: true, organizationId: true },
      take: batchSize,
    });
    for (const row of held) {
      const cid = correlationId();
      await this.audit.record(
        RecordingEvents.legalHoldSuppressed({
          organizationId: row.organizationId,
          recordingId: row.id,
          correlationId: cid,
        }),
      );
      await this.appendLifecycle(row.id, cid, 'LEGAL_HOLD_SUPPRESSED');
      suppressed += 1;
    }

    // Claim due rows with SKIP LOCKED so overlapping ticks never double-handle a row.
    const due = await this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<{ id: string }[]>(
        Prisma.sql`SELECT "id" FROM "Recording"
          WHERE "status" = 'FINALIZED'
            AND "legalHold" = false
            AND "retentionDueAt" IS NOT NULL
            AND "retentionDueAt" <= ${ranAt}
          ORDER BY "retentionDueAt" ASC
          LIMIT ${batchSize}
          FOR UPDATE SKIP LOCKED`,
      );
      return rows.map((r) => r.id);
    });

    for (const recordingId of due) {
      const recording = await this.prisma.recording.findUnique({
        where: { id: recordingId },
      });
      if (recording === null || recording.status !== 'FINALIZED') continue;

      // Delete the media (idempotent — a missing key is a no-op).
      if (recording.storageKey !== null) {
        await this.storage.delete({ key: recording.storageKey });
      }

      // The EXACTLY-ONCE guarded transition: only a still-FINALIZED row is flipped.
      const result = await this.prisma.recording.updateMany({
        where: { id: recordingId, status: 'FINALIZED' },
        data: {
          status: 'DELETED_BY_RETENTION',
          storageKey: null,
          sizeBytes: null,
          deletedAt: ranAt,
          deletionReason: 'RETENTION_EXPIRY',
        },
      });
      if (result.count !== 1) continue; // someone else handled it — idempotent no-op

      deleted += 1;
      const cid = correlationId();
      await this.audit.record(
        RecordingEvents.retentionDeleted({
          organizationId: recording.organizationId,
          recordingId,
          retentionPolicyApplied: recording.retentionPolicyApplied,
          correlationId: cid,
        }),
      );
      await this.appendLifecycle(recordingId, cid, 'RETENTION_DELETED', {
        recording,
      });
    }

    this.logger.log(
      {
        sweeper: 'recording-retention',
        ranAt: ranAt.toISOString(),
        recordingsDeleted: deleted,
        recordingsSuppressedByHold: suppressed,
      },
      'sweeper heartbeat',
    );
    return deleted;
  }

  private async appendLifecycle(
    recordingId: string,
    cid: string,
    eventType: 'RETENTION_DELETED' | 'LEGAL_HOLD_SUPPRESSED',
    extra?: {
      recording: {
        organizationId: string;
        mediaSessionId: string;
        meetingId: string;
        retentionPolicyApplied: string | null;
      };
    },
  ): Promise<void> {
    const recording =
      extra?.recording ??
      (await this.prisma.recording.findUnique({
        where: { id: recordingId },
        select: {
          organizationId: true,
          mediaSessionId: true,
          meetingId: true,
          retentionPolicyApplied: true,
        },
      }));
    if (recording === null) return;
    await this.prisma.recordingLifecycleEvent.create({
      data: {
        organizationId: recording.organizationId,
        recordingId,
        mediaSessionId: recording.mediaSessionId,
        meetingId: recording.meetingId,
        eventType,
        actorType: 'SYSTEM',
        ...(eventType === 'RETENTION_DELETED'
          ? {
              reason: 'RETENTION_EXPIRY',
              newValue: { retentionPolicyApplied: recording.retentionPolicyApplied },
            }
          : { reason: 'legal_hold' }),
        correlationId: cid,
      },
    });
  }
}
