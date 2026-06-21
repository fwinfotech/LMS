import { Inject, Injectable } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import type { PrismaClient } from '@repo/conferencing-db';
import { Prisma } from '@repo/conferencing-db';
import { correlationId } from '@repo/conferencing-domain';
import { Logger } from 'nestjs-pino';

import { AuditRecorder } from '../audit/audit-recorder.service.js';
import { IdentityEvents } from '../audit/identity-access-events.js';
import { PRISMA } from '../database/database.module.js';

/**
 * T037 — invitation expiry sweeper (research R12, Article X). Use-time
 * checks remain authoritative (the sweeper is bookkeeping, not security):
 * every 5 minutes, due PENDING rows are claimed with
 * `SELECT … FOR UPDATE SKIP LOCKED` and transitioned to EXPIRED with exactly
 * one idempotent `invitation.expired` audit event per transition. A
 * structured heartbeat is logged on every run so a missed tick is detectable.
 */
@Injectable()
export class InvitationExpirySweeper {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    private readonly audit: AuditRecorder,
    private readonly logger: Logger,
  ) {}

  @Cron(CronExpression.EVERY_5_MINUTES)
  async sweep(): Promise<number> {
    const ranAt = new Date();
    const runCorrelationId = correlationId();

    const transitioned = await this.prisma.$transaction(async (tx) => {
      const due = await tx.$queryRaw<{ id: string; organizationId: string }[]>(
        Prisma.sql`SELECT "id", "organizationId" FROM "Invitation"
          WHERE "status" = 'PENDING' AND "expiresAt" <= ${ranAt}
          FOR UPDATE SKIP LOCKED`,
      );
      let count = 0;
      for (const row of due) {
        // Idempotent: the guarded update transitions a row exactly once, so
        // exactly one audit event exists per PENDING→EXPIRED transition.
        const result = await tx.invitation.updateMany({
          where: { id: row.id, status: 'PENDING' },
          data: { status: 'EXPIRED', statusChangedAt: ranAt },
        });
        if (result.count === 1) {
          await this.audit.record(
            IdentityEvents.invitationExpired({
              organizationId: row.organizationId,
              invitationId: row.id,
              correlationId: runCorrelationId,
            }),
            tx,
          );
          count += 1;
        }
      }
      return count;
    });

    // Article X heartbeat — a missed tick is detectable from log absence.
    this.logger.log(
      {
        sweeper: 'invitation-expiry',
        ranAt: ranAt.toISOString(),
        rowsTransitioned: transitioned,
      },
      'sweeper heartbeat',
    );
    return transitioned;
  }
}
