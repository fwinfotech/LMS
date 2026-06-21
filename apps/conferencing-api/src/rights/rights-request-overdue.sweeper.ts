import { Inject, Injectable } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import type { PrismaClient } from '@repo/conferencing-db';
import { Prisma } from '@repo/conferencing-db';
import { correlationId } from '@repo/conferencing-domain';
import { Logger } from 'nestjs-pino';

import { AuditRecorder } from '../audit/audit-recorder.service.js';
import { RightsRequestEvents } from '../audit/rights-request-events.js';
import { API_ENV, type ApiEnv } from '../config/env.js';
import { PRISMA } from '../database/database.module.js';

/**
 * Feature 021 — the server-authoritative, idempotent overdue sweep (Article X — mirrors
 * 008's RecordingRetentionSweeper). Every minute (when RIGHTS_REQUEST_OVERDUE_SWEEP_ENABLED)
 * claim non-terminal requests whose SLA deadline has passed and that have not yet been
 * flagged (status IN (RECEIVED, IDENTITY_VERIFIED) AND dueAt <= now AND overdueFlaggedAt IS
 * NULL) with FOR UPDATE SKIP LOCKED in bounded batches, and for each: a GUARDED updateMany
 * setting overdueFlaggedAt (the EXACTLY-ONCE primitive — a re-run/overlapping tick finds the
 * row already flagged and skips it) + a rights_request.overdue audit event (SYSTEM). A
 * FULFILLED/REJECTED request is NEVER flagged (it is excluded by the status claim). The
 * SINGLETON injects the RAW global PrismaClient (NOT TenantPrismaService) so it sweeps across
 * orgs, stamping each audit event with the row's own organizationId. Exposes markOverdueDue()
 * so tests run it deterministically (no @Cron wait).
 */
@Injectable()
export class RightsRequestOverdueSweeper {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(API_ENV) private readonly env: ApiEnv,
    private readonly audit: AuditRecorder,
    private readonly logger: Logger,
  ) {}

  @Cron(CronExpression.EVERY_MINUTE)
  async scheduledSweep(): Promise<void> {
    if (!this.env.rightsRequestOverdueSweepEnabled) return;
    await this.markOverdueDue();
  }

  /** Directly-invocable sweep (tests call this, no tick wait). Returns the count flagged. */
  async markOverdueDue(batchSize = 200): Promise<number> {
    const ranAt = new Date();
    let flagged = 0;

    // Claim due, non-terminal, not-yet-flagged rows with SKIP LOCKED so overlapping
    // ticks never double-handle a row.
    const due = await this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<{ id: string }[]>(
        Prisma.sql`SELECT "id" FROM "data_principal_rights_request"
          WHERE "status" IN ('RECEIVED', 'IDENTITY_VERIFIED')
            AND "dueAt" <= ${ranAt}
            AND "overdueFlaggedAt" IS NULL
          ORDER BY "dueAt" ASC
          LIMIT ${batchSize}
          FOR UPDATE SKIP LOCKED`,
      );
      return rows.map((r) => r.id);
    });

    for (const requestId of due) {
      // The EXACTLY-ONCE guarded flag: only a still-unflagged, still-non-terminal row.
      const result = await this.prisma.dataPrincipalRightsRequest.updateMany({
        where: {
          id: requestId,
          overdueFlaggedAt: null,
          status: { in: ['RECEIVED', 'IDENTITY_VERIFIED'] },
        },
        data: { overdueFlaggedAt: ranAt },
      });
      if (result.count !== 1) continue; // someone else handled it — idempotent no-op

      const request = await this.prisma.dataPrincipalRightsRequest.findUnique({
        where: { id: requestId },
      });
      if (request === null) continue;

      flagged += 1;
      const cid = correlationId();
      await this.audit.record(
        RightsRequestEvents.overdue({
          organizationId: request.organizationId,
          requestId: request.id,
          requestType: request.requestType,
          subjectKey: request.subjectKey,
          status: request.status,
          correlationId: cid,
        }),
      );
    }

    this.logger.log(
      {
        sweeper: 'rights-request-overdue',
        ranAt: ranAt.toISOString(),
        requestsFlagged: flagged,
      },
      'sweeper heartbeat',
    );
    return flagged;
  }
}
