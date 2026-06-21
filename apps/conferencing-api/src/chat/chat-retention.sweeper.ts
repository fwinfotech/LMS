import { Inject, Injectable } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import type { PrismaClient } from '@repo/conferencing-db';
import { Prisma } from '@repo/conferencing-db';
import { correlationId } from '@repo/conferencing-domain';
import { Logger } from 'nestjs-pino';

import { AuditRecorder } from '../audit/audit-recorder.service.js';
import { ChatEvents } from '../audit/chat-events.js';
import { API_ENV, type ApiEnv } from '../config/env.js';
import { PRISMA } from '../database/database.module.js';
import { SESSION_REALTIME_PORT, type SessionRealtimePort } from '../media/session-realtime.port.js';
import { toChatDeletedPayload } from './chat.mappers.js';
import { ChatModerationService } from './chat-moderation.service.js';

/**
 * T060 — the server-authoritative chat retention sweeper (US6, Article X). Modeled
 * on 004's SessionReconcileSweeper: every minute (when CHAT_RETENTION_SWEEP_ENABLED)
 * claim due ChatMessage rows (state=ACTIVE AND retentionDueAt <= now AND
 * legalHold=false) with FOR UPDATE SKIP LOCKED in bounded batches, call the SHARED
 * ChatModerationService.tombstone(...) with reason=RETENTION_EXPIRY/SYSTEM for each
 * (the SAME guarded primitive → exactly-once, idempotent under re-run/overlap/
 * missed-tick), record chat.retention_deleted (SYSTEM, policy applied), publish a
 * chatDeleted delta per tombstoned message, and emit a per-run heartbeat log. The
 * legal-hold suppression is the claim predicate excluding held rows (FR-019).
 * Exposes sweepDueMessages() so tests run it deterministically (no @Cron wait).
 */
@Injectable()
export class ChatRetentionSweeper {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(API_ENV) private readonly env: ApiEnv,
    @Inject(SESSION_REALTIME_PORT) private readonly realtime: SessionRealtimePort,
    private readonly moderation: ChatModerationService,
    private readonly audit: AuditRecorder,
    private readonly logger: Logger,
  ) {}

  @Cron(CronExpression.EVERY_MINUTE)
  async scheduledSweep(): Promise<void> {
    if (!this.env.chatRetentionSweepEnabled) return;
    await this.sweepDueMessages();
  }

  /** Directly-invocable sweep (tests call this, no tick wait). Returns the count tombstoned. */
  async sweepDueMessages(batchSize = 200): Promise<number> {
    const ranAt = new Date();
    let tombstoned = 0;

    // Claim due rows with SKIP LOCKED so overlapping ticks never double-handle a row.
    const due = await this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<{ id: string }[]>(
        Prisma.sql`SELECT "id" FROM "ChatMessage"
          WHERE "state" = 'ACTIVE'
            AND "legalHold" = false
            AND "retentionDueAt" IS NOT NULL
            AND "retentionDueAt" <= ${ranAt}
          ORDER BY "retentionDueAt" ASC
          LIMIT ${batchSize}
          FOR UPDATE SKIP LOCKED`,
      );
      return rows.map((r) => r.id);
    });

    for (const messageId of due) {
      const cid = correlationId();
      const outcome = await this.moderation.tombstone(messageId, {
        reason: 'RETENTION_EXPIRY',
        deletedByType: 'SYSTEM',
        correlationId: cid,
        actor: { actorType: 'SYSTEM' },
      });
      if (!outcome.changed) continue; // someone else handled it — idempotent no-op
      tombstoned += 1;
      await this.audit.record(
        ChatEvents.retentionDeleted({
          organizationId: outcome.row.organizationId,
          messageId,
          retentionDueAt: outcome.row.retentionDueAt?.toISOString() ?? ranAt.toISOString(),
          correlationId: cid,
        }),
      );
      this.realtime.chatDeleted(
        outcome.row.meetingId,
        outcome.recipientKeys,
        toChatDeletedPayload(outcome.row),
      );
    }

    this.logger.log(
      {
        sweeper: 'chat-retention',
        ranAt: ranAt.toISOString(),
        messagesTombstoned: tombstoned,
      },
      'sweeper heartbeat',
    );
    return tombstoned;
  }
}
