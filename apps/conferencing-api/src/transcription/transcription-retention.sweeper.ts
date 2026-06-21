import { Inject, Injectable } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import type { PrismaClient } from '@repo/conferencing-db';
import { Prisma } from '@repo/conferencing-db';
import { correlationId } from '@repo/conferencing-domain';
import { Logger } from 'nestjs-pino';

import { AuditRecorder } from '../audit/audit-recorder.service.js';
import { TranscriptionEvents } from '../audit/transcription-events.js';
import { API_ENV, type ApiEnv } from '../config/env.js';
import { PRISMA } from '../database/database.module.js';
import { OBJECT_STORAGE_PORT, type ObjectStoragePort } from '../recording/object-storage.port.js';

/**
 * Feature 033 — the server-authoritative, idempotent transcript/summary retention delete sweep
 * (US5, Article X — mirrors 008's RecordingRetentionSweeper exactly). Every minute (when
 * TRANSCRIPTION_RETENTION_SWEEP_ENABLED) claim due transcriptions (status=FINALIZED AND
 * retentionDueAt <= now AND legalHold=false) with FOR UPDATE SKIP LOCKED in bounded batches,
 * and for each: ObjectStoragePort.delete the transcript media AND every related summary's media
 * (idempotent — a missing key is a no-op), a GUARDED updateMany flipping FINALIZED →
 * DELETED_BY_RETENTION + nulling storageKey (the EXACTLY-ONCE primitive — a re-run/overlapping
 * tick finds the row no longer FINALIZED-due and skips it), record transcription.retention_deleted
 * (SYSTEM) + the RETENTION_DELETED lifecycle event.
 *
 * The contentHash, the AiTranscriptionEvent evidence ledger, AND the consent records are NEVER
 * touched (FR-006) — the media is deleted, the evidence + consent survive. A due+held
 * transcription observed by the sweeper is LOGGED as legal_hold_suppressed (the hold delays,
 * never cancels) without deletion. Exposes sweepDueTranscriptions() so tests run it
 * deterministically (no @Cron wait).
 */
@Injectable()
export class TranscriptionRetentionSweeper {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(API_ENV) private readonly env: ApiEnv,
    @Inject(OBJECT_STORAGE_PORT) private readonly storage: ObjectStoragePort,
    private readonly audit: AuditRecorder,
    private readonly logger: Logger,
  ) {}

  @Cron(CronExpression.EVERY_MINUTE)
  async scheduledSweep(): Promise<void> {
    if (!this.env.transcriptionRetentionSweepEnabled) return;
    await this.sweepDueTranscriptions();
  }

  /** Directly-invocable sweep (tests call this, no tick wait). Returns the count deleted. */
  async sweepDueTranscriptions(batchSize = 200): Promise<number> {
    const ranAt = new Date();
    let deleted = 0;
    let suppressed = 0;

    // First: log + count due+held transcriptions the sweeper observes (the hold suppression —
    // delays, never cancels). The claim below excludes them.
    const held = await this.prisma.aiTranscriptionSession.findMany({
      where: {
        status: 'FINALIZED',
        legalHold: true,
        retentionDueAt: { not: null, lte: ranAt },
      },
      select: { id: true, organizationId: true, meetingId: true },
      take: batchSize,
    });
    for (const row of held) {
      const cid = correlationId();
      await this.audit.record(
        TranscriptionEvents.legalHoldSuppressed({
          organizationId: row.organizationId,
          transcriptionSessionId: row.id,
          correlationId: cid,
        }),
      );
      await this.appendEvent(
        row.id,
        row.meetingId,
        row.organizationId,
        'LEGAL_HOLD_SUPPRESSED',
        cid,
      );
      suppressed += 1;
    }

    // Claim due rows with SKIP LOCKED so overlapping ticks never double-handle a row.
    const due = await this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<{ id: string }[]>(
        Prisma.sql`SELECT "id" FROM "AiTranscriptionSession"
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

    for (const sessionId of due) {
      const session = await this.prisma.aiTranscriptionSession.findUnique({
        where: { id: sessionId },
      });
      if (session === null || session.status !== 'FINALIZED') continue;

      // Delete the transcript media (idempotent — a missing key is a no-op).
      if (session.storageKey !== null) {
        await this.storage.delete({ key: session.storageKey });
      }
      // Delete every related summary's media too + null its storageKey (the evidence row stays).
      const summaries = await this.prisma.aiSummary.findMany({
        where: { transcriptionSessionId: sessionId, storageKey: { not: null } },
        select: { id: true, storageKey: true },
      });
      for (const summary of summaries) {
        if (summary.storageKey !== null) {
          await this.storage.delete({ key: summary.storageKey });
        }
        await this.prisma.aiSummary.update({
          where: { id: summary.id },
          data: { storageKey: null },
        });
      }

      // The EXACTLY-ONCE guarded transition: only a still-FINALIZED row is flipped. The
      // contentHash + the event ledger + the consent records SURVIVE (FR-006).
      const result = await this.prisma.aiTranscriptionSession.updateMany({
        where: { id: sessionId, status: 'FINALIZED' },
        data: {
          status: 'DELETED_BY_RETENTION',
          storageKey: null,
          deletedAt: ranAt,
          deletionReason: 'RETENTION_EXPIRY',
        },
      });
      if (result.count !== 1) continue; // someone else handled it — idempotent no-op

      deleted += 1;
      const cid = correlationId();
      await this.audit.record(
        TranscriptionEvents.retentionDeleted({
          organizationId: session.organizationId,
          transcriptionSessionId: sessionId,
          correlationId: cid,
        }),
      );
      await this.appendEvent(
        sessionId,
        session.meetingId,
        session.organizationId,
        'RETENTION_DELETED',
        cid,
      );
    }

    this.logger.log(
      {
        sweeper: 'transcription-retention',
        ranAt: ranAt.toISOString(),
        transcriptionsDeleted: deleted,
        transcriptionsSuppressedByHold: suppressed,
      },
      'sweeper heartbeat',
    );
    return deleted;
  }

  private async appendEvent(
    transcriptionSessionId: string,
    meetingId: string,
    organizationId: string,
    eventType: 'RETENTION_DELETED' | 'LEGAL_HOLD_SUPPRESSED',
    cid: string,
  ): Promise<void> {
    await this.prisma.aiTranscriptionEvent.create({
      data: {
        organizationId,
        transcriptionSessionId,
        meetingId,
        eventType,
        actorType: 'SYSTEM',
        ...(eventType === 'RETENTION_DELETED'
          ? { reason: 'RETENTION_EXPIRY' }
          : { reason: 'legal_hold' }),
        correlationId: cid,
      },
    });
  }
}
