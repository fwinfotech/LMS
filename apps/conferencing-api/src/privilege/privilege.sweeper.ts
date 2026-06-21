import { Inject, Injectable } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import type { PrismaClient } from '@repo/conferencing-db';
import { Prisma } from '@repo/conferencing-db';
import { Logger } from 'nestjs-pino';

import { API_ENV, type ApiEnv } from '../config/env.js';
import { PRISMA } from '../database/database.module.js';
import { PrivilegeService } from './privilege.service.js';

/**
 * Feature 030 — the server-authoritative, idempotent privilege resolve-on-session-end
 * sweep (US1/FR-006, Article X — mirrors the 008 RecordingRetentionSweeper shape). Every
 * minute (when PRIVILEGE_RESOLVE_SWEEP_ENABLED) it claims ENDED MediaSessions that still
 * have an OPEN privilege interval (FOR UPDATE SKIP LOCKED, bounded batches) and closes
 * each open interval as RESOLVED_ON_END via PrivilegeService — so no un-redacted
 * privileged span persists past a host disconnect. Idempotent: a re-run / overlapping
 * tick finds no OPEN interval and is a no-op. Exposes resolvePending() so tests run it
 * deterministically (no @Cron wait).
 */
@Injectable()
export class PrivilegeResolveSweeper {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(API_ENV) private readonly env: ApiEnv,
    private readonly privilege: PrivilegeService,
    private readonly logger: Logger,
  ) {}

  @Cron(CronExpression.EVERY_MINUTE)
  async scheduledSweep(): Promise<void> {
    if (!this.env.privilegeResolveSweepEnabled) return;
    await this.resolvePending();
  }

  /** Directly-invocable sweep (tests call this, no tick wait). Returns the intervals closed. */
  async resolvePending(batchSize = 200): Promise<number> {
    // Claim the OPEN privilege-interval rows on ENDED sessions (FOR UPDATE SKIP LOCKED;
    // DISTINCT is not allowed WITH FOR UPDATE, so lock the interval rows and derive the
    // distinct sessions in JS — each interval's own row is locked, so overlapping ticks
    // never double-handle one). The per-session close below is itself a guarded CAS.
    const sessionIds = await this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<{ mediaSessionId: string }[]>(
        Prisma.sql`SELECT pi."mediaSessionId"
          FROM "recording_privilege_interval" pi
          JOIN "MediaSession" ms ON ms."id" = pi."mediaSessionId"
          WHERE pi."endedAt" IS NULL
            AND ms."endedAt" IS NOT NULL
          ORDER BY pi."startedAt" ASC
          LIMIT ${batchSize}
          FOR UPDATE OF pi SKIP LOCKED`,
      );
      return [...new Set(rows.map((r) => r.mediaSessionId))];
    });

    let resolved = 0;
    for (const mediaSessionId of sessionIds) {
      resolved += await this.privilege.resolveOpenIntervalsForSession(mediaSessionId);
    }

    this.logger.log(
      {
        sweeper: 'privilege-resolve',
        ranAt: new Date().toISOString(),
        intervalsResolved: resolved,
      },
      'sweeper heartbeat',
    );
    return resolved;
  }
}
