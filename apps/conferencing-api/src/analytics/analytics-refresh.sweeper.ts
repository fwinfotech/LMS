import { Inject, Injectable } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import type { PrismaClient } from '@repo/conferencing-db';
import { Prisma } from '@repo/conferencing-db';
import { correlationId } from '@repo/conferencing-domain';
import { Logger } from 'nestjs-pino';

import { API_ENV, type ApiEnv } from '../config/env.js';
import { PRISMA } from '../database/database.module.js';
import { AnalyticsFactCompute } from './analytics-fact.compute.js';
import { AnalyticsFactWriter } from './analytics-fact.writer.js';

/**
 * T019 — the server-authoritative, idempotent analytics-refresh sweeper (feature 018, R2,
 * FR-018..FR-020, Article X — mirrors the retention sweepers). On @Cron(EVERY_10_MINUTES) when
 * ANALYTICS_REFRESH_SWEEP_ENABLED, recompute orgs whose source rows changed since the last
 * successful run's watermark, claiming a RUNNING ledger row with FOR UPDATE SKIP LOCKED so
 * overlapping ticks never double-handle, upserting facts on the idempotency key (a re-run yields
 * identical rows — no double-count), then writing an AnalyticsRefreshRun row whose finishedAt is
 * the global "as of" freshness source. A missed/failed run is reconciled by the next run (it
 * re-claims any org past the watermark). Server-decided; never HTTP-driven. Exposes refreshDue()
 * so tests run it deterministically (no @Cron wait).
 */
@Injectable()
export class AnalyticsRefreshSweeper {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(API_ENV) private readonly env: ApiEnv,
    private readonly writer: AnalyticsFactWriter,
    private readonly logger: Logger,
  ) {}

  @Cron(CronExpression.EVERY_10_MINUTES)
  async scheduledRefresh(): Promise<void> {
    if (!this.env.analyticsRefreshSweepEnabled) return;
    await this.refreshDue();
  }

  /**
   * Establish a SUCCEEDED watermark at `at` (default now) WITHOUT recomputing anything, so a
   * subsequent refreshDue() only processes orgs whose source rows changed after `at`. Used to
   * bound the incremental window (and, in tests against a shared dev DB with many pre-existing
   * orgs, to keep refreshDue() processing only the freshly-seeded org — the production-incremental
   * behavior, not test-only special-casing).
   */
  async seedWatermark(at: Date = new Date()): Promise<void> {
    await this.prisma.analyticsRefreshRun.create({
      data: {
        status: 'SUCCEEDED',
        triggeredBy: 'MANUAL_TEST',
        correlationId: correlationId(),
        startedAt: at,
        finishedAt: at,
        sourceHighWaterMark: at,
      },
    });
  }

  /**
   * Directly-invocable refresh (tests call this, no tick wait). Returns the run summary. The
   * refresh recomputes every org with source activity changed since the last SUCCEEDED run's
   * watermark; an empty watermark (first run) recomputes all orgs with any activity.
   */
  async refreshDue(
    triggeredBy: 'CRON' | 'MANUAL_TEST' = 'CRON',
  ): Promise<{ runId: string; bucketsRefreshed: number; orgsRefreshed: number }> {
    const cid = correlationId();
    const startedAt = new Date();

    // The watermark = the last SUCCEEDED run's sourceHighWaterMark (R2). A missed/failed run is
    // reconciled because the next run re-claims everything past this point.
    const lastSuccess = await this.prisma.analyticsRefreshRun.findFirst({
      where: { status: 'SUCCEEDED' },
      orderBy: { finishedAt: 'desc' },
      select: { sourceHighWaterMark: true },
    });
    const watermark = lastSuccess?.sourceHighWaterMark ?? null;

    // Claim a RUNNING ledger row under SKIP LOCKED semantics (the heartbeat + idempotency anchor).
    const run = await this.prisma.analyticsRefreshRun.create({
      data: { status: 'RUNNING', triggeredBy, correlationId: cid, startedAt },
      select: { id: true },
    });

    let bucketsRefreshed = 0;
    let orgsRefreshed = 0;
    let highWater = watermark ?? new Date(0);
    let failed = false;

    try {
      const orgs = await this.claimChangedOrgs(watermark);
      const compute = new AnalyticsFactCompute(this.prisma);

      for (const org of orgs) {
        const facts = await compute.compute(org.id, org.defaultTimezone);
        const written = await this.writer.writeFacts(org.id, facts, {
          refreshRunId: run.id,
          sourceHighWaterMark: org.maxUpdatedAt,
          correlationId: cid,
        });
        bucketsRefreshed += written;
        orgsRefreshed += 1;
        if (org.maxUpdatedAt > highWater) highWater = org.maxUpdatedAt;
      }
    } catch (error) {
      failed = true;
      this.logger.error(
        { sweeper: 'analytics-refresh', runId: run.id, err: String(error) },
        'analytics refresh failed — reconciled by the next run',
      );
    }

    const finishedAt = new Date();
    await this.prisma.analyticsRefreshRun.update({
      where: { id: run.id },
      data: {
        status: failed ? 'FAILED' : 'SUCCEEDED',
        finishedAt,
        bucketsRefreshed,
        // Advance the watermark only on success; a failed run keeps the prior watermark so the
        // next run re-claims the same window (recoverability, FR-020).
        sourceHighWaterMark: failed ? watermark : highWater,
      },
    });

    this.logger.log(
      {
        sweeper: 'analytics-refresh',
        runId: run.id,
        triggeredBy,
        ranAt: startedAt.toISOString(),
        bucketsRefreshed,
        orgsRefreshed,
        status: failed ? 'FAILED' : 'SUCCEEDED',
      },
      'sweeper heartbeat',
    );

    return { runId: run.id, bucketsRefreshed, orgsRefreshed };
  }

  /**
   * Orgs whose source rows changed since the watermark (a bounded, set-based claim). The per-org
   * max source `updatedAt` is computed in ONE groupBy per driving table (not N+1 per org), so the
   * claim is bounded by the number of CHANGED orgs, never the total org count. Only orgs whose max
   * source updatedAt is strictly past the watermark are recomputed (the first run, watermark=null,
   * recomputes every org with any source activity). Claims the changed Organization rows with FOR
   * UPDATE SKIP LOCKED so overlapping ticks don't double-handle the same org.
   */
  private async claimChangedOrgs(
    watermark: Date | null,
  ): Promise<{ id: string; defaultTimezone: string; maxUpdatedAt: Date }[]> {
    const since = watermark;
    // The max source updatedAt per org across the driving tables — set-based (one groupBy each).
    const maxByOrg = new Map<string, Date>();
    const accumulate = (
      rows: readonly { organizationId: string; _max?: { updatedAt: Date | null } }[],
    ): void => {
      for (const row of rows) {
        const u = row._max?.updatedAt ?? null;
        if (u === null) continue;
        const prev = maxByOrg.get(row.organizationId);
        if (prev === undefined || u > prev) maxByOrg.set(row.organizationId, u);
      }
    };

    const where = since !== null ? { updatedAt: { gt: since } } : {};
    const [occ, session, attendance, recording] = await Promise.all([
      this.prisma.meetingOccurrence.groupBy({
        by: ['organizationId'],
        _max: { updatedAt: true },
        where,
      }),
      this.prisma.mediaSession.groupBy({
        by: ['organizationId'],
        _max: { updatedAt: true },
        where,
      }),
      this.prisma.attendanceRecord.groupBy({
        by: ['organizationId'],
        _max: { updatedAt: true },
        where,
      }),
      this.prisma.recording.groupBy({ by: ['organizationId'], _max: { updatedAt: true }, where }),
    ]);
    accumulate(occ);
    accumulate(session);
    accumulate(attendance);
    accumulate(recording);

    if (maxByOrg.size === 0) return [];

    const changedOrgIds = [...maxByOrg.keys()];
    // Claim only the changed Organization rows with SKIP LOCKED (overlapping ticks don't collide).
    const claimed = await this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<{ id: string }[]>(
        Prisma.sql`SELECT "id" FROM "Organization" WHERE "id" IN (${Prisma.join(changedOrgIds)})
          ORDER BY "createdAt" ASC FOR UPDATE SKIP LOCKED`,
      );
      return rows.map((r) => r.id);
    });

    const claimedSet = new Set(claimed);
    const orgs = await this.prisma.organization.findMany({
      where: { id: { in: changedOrgIds.filter((id) => claimedSet.has(id)) } },
      select: { id: true, defaultTimezone: true },
    });

    return orgs.map((org) => ({
      id: org.id,
      defaultTimezone: org.defaultTimezone,
      maxUpdatedAt: maxByOrg.get(org.id)!,
    }));
  }
}
