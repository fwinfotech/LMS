import { Inject, Injectable } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import type { PrismaClient } from '@repo/conferencing-db';
import { Prisma } from '@repo/conferencing-db';
import { Logger } from 'nestjs-pino';

import { API_ENV, type ApiEnv } from '../config/env.js';
import { PRISMA } from '../database/database.module.js';

/** Stale PENDING MFA enrollments are cleared after 24 h. */
const STALE_ENROLLMENT_MS = 24 * 60 * 60_000;

/**
 * T105 — session + stale-enrollment sweeper (research R12, Article X).
 * Idempotent: claims due rows with `FOR UPDATE SKIP LOCKED`, marks expired
 * sessions revoked('expired') and clears stale PENDING MFA enrollments.
 * Emits a structured per-run heartbeat so a missed tick is detectable.
 */
@Injectable()
export class SessionSweeper {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(API_ENV) private readonly env: ApiEnv,
    private readonly logger: Logger,
  ) {}

  @Cron(CronExpression.EVERY_5_MINUTES)
  async sweep(): Promise<void> {
    const ranAt = new Date();
    const idleCutoff = new Date(ranAt.getTime() - this.env.refreshIdleDays * 86_400_000);

    const sessionsExpired = await this.prisma.$transaction(async (tx) => {
      const due = await tx.$queryRaw<{ id: string }[]>(
        Prisma.sql`SELECT "id" FROM "Session"
          WHERE "revokedAt" IS NULL
            AND ("absoluteExpiresAt" <= ${ranAt} OR "lastUsedAt" <= ${idleCutoff})
          FOR UPDATE SKIP LOCKED`,
      );
      if (due.length === 0) return 0;
      const result = await tx.session.updateMany({
        where: { id: { in: due.map((row) => row.id) }, revokedAt: null },
        data: { revokedAt: ranAt, revokedReason: 'expired' },
      });
      return result.count;
    });

    const staleCutoff = new Date(ranAt.getTime() - STALE_ENROLLMENT_MS);
    const enrollmentsCleared = await this.prisma.$transaction(async (tx) => {
      const due = await tx.$queryRaw<{ id: string }[]>(
        Prisma.sql`SELECT "id" FROM "Account"
          WHERE "mfaState" = 'PENDING' AND "updatedAt" <= ${staleCutoff}
          FOR UPDATE SKIP LOCKED`,
      );
      if (due.length === 0) return 0;
      const result = await tx.account.updateMany({
        where: { id: { in: due.map((row) => row.id) }, mfaState: 'PENDING' },
        data: { mfaState: 'DISABLED', mfaSecretEnc: null },
      });
      return result.count;
    });

    // Article X heartbeat — a missed tick is detectable from log absence.
    this.logger.log(
      {
        sweeper: 'session-expiry',
        ranAt: ranAt.toISOString(),
        sessionsExpired,
        enrollmentsCleared,
      },
      'sweeper heartbeat',
    );
  }
}
