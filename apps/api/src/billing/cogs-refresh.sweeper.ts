import { Inject, Injectable } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { type PrismaClient, type UsageMeter } from '@repo/database';
import { correlationId } from '@repo/shared';
import { Logger } from 'nestjs-pino';
import { AuditRecorder } from '../audit/audit-recorder.service.js';
import { API_ENV, type ApiEnv } from '../config/env.js';
import { PRISMA } from '../database/database.module.js';
import { MeteringEvents } from './metering-events.js';

/** The first UTC day of a 'YYYY-MM' period — the CogsDailyFact bucketDate. */
function periodKeyToDate(periodKey: string): Date {
  return new Date(`${periodKey}-01T00:00:00.000Z`);
}

/**
 * Feature 040 (T008) — the CogsRefreshSweeper + its writer: the DERIVED per-tenant COGS read-model
 * (FR-005, the 018 AnalyticsDailyFact + @Cron-refresh precedent). On @Cron(EVERY_10_MINUTES) when
 * COGS_REFRESH_SWEEP_ENABLED, it refreshes the COGS facts for every org with metered usage,
 * reading MeteredUsage FACTS ONLY (never the hot source tables — FR-005) via the GLOBAL Prisma
 * client, summing the per-period micro-unit quantities per (org, period, meter), attributing the
 * unit cost from the platform CostRate catalog, and UPSERTING CogsDailyFact on the idempotency key
 * (organizationId, bucketDate, meter) so a re-run yields IDENTICAL rows (no double-count). Small-
 * cohort suppression is N/A (COGS is the org's own cost, not a cross-cohort aggregate). The facts
 * are content-free (counts + minor amounts only). Emits cogs.refreshed (SYSTEM) per org.
 *
 * The @Cron is gated by COGS_REFRESH_SWEEP_ENABLED (OFF in dev/test); tests invoke refreshCogs()
 * directly (timing-independent).
 */
@Injectable()
export class CogsRefreshSweeper {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(API_ENV) private readonly env: ApiEnv,
    private readonly audit: AuditRecorder,
    private readonly logger: Logger,
  ) {}

  @Cron(CronExpression.EVERY_10_MINUTES)
  async cron(): Promise<void> {
    if (!this.env.cogsRefreshSweepEnabled) return;
    await this.refreshCogs();
  }

  /**
   * The directly-invokable COGS refresh (Article X). When `organizationId` is supplied, refreshes
   * just that org (deterministic for tests on the shared dev DB); else every org with metered
   * usage. Returns the run summary.
   */
  async refreshCogs(
    options: { organizationId?: string } = {},
  ): Promise<{ runId: string; orgsRefreshed: number; factsWritten: number }> {
    const runId = correlationId();
    const ranAt = new Date();

    // The CostRate catalog (platform-level; one active rate per meter) — read ONCE per run.
    const rates = await this.prisma.costRate.findMany();
    const rateByMeter = new Map<UsageMeter, bigint>();
    for (const r of rates) rateByMeter.set(r.meter, r.unitCostMicro);

    // The orgs to refresh — those with metered usage (FACTS ONLY, never the hot tables).
    const orgIds =
      options.organizationId !== undefined
        ? [options.organizationId]
        : (
            await this.prisma.meteredUsage.groupBy({ by: ['organizationId'] })
          ).map((r) => r.organizationId);

    let orgsRefreshed = 0;
    let factsWritten = 0;
    for (const organizationId of orgIds) {
      const written = await this.refreshOrg(
        organizationId,
        rateByMeter,
        runId,
        ranAt,
      );
      if (written.facts > 0 || written.touched) orgsRefreshed += 1;
      factsWritten += written.facts;
    }

    this.logger.log(
      {
        sweeper: 'cogs-refresh',
        runId,
        ranAt: ranAt.toISOString(),
        orgsRefreshed,
        factsWritten,
      },
      'sweeper heartbeat',
    );
    return { runId, orgsRefreshed, factsWritten };
  }

  /**
   * Refresh ONE org's COGS facts from its MeteredUsage rows. Sums quantityMicro per (period,
   * meter), attributes cost = round(sumQty × unitCostMicro / 1e12), and upserts the fact on the
   * idempotency key. Emits cogs.refreshed in-tx. Returns the facts written + a touched flag.
   */
  private async refreshOrg(
    organizationId: string,
    rateByMeter: Map<UsageMeter, bigint>,
    runId: string,
    sourceHighWaterMark: Date,
  ): Promise<{ facts: number; touched: boolean }> {
    // SUM the metered quantities per (periodKey, meter) — FACTS ONLY (FR-005).
    const grouped = await this.prisma.meteredUsage.groupBy({
      by: ['periodKey', 'meter'],
      where: { organizationId },
      _sum: { quantityMicro: true },
    });
    if (grouped.length === 0) return { facts: 0, touched: false };

    let totalCostMinor = 0;
    let facts = 0;
    await this.prisma.$transaction(async (tx) => {
      for (const g of grouped) {
        const quantityMicro = g._sum.quantityMicro ?? 0n;
        const unitCostMicro = rateByMeter.get(g.meter) ?? 0n;
        // costMinor = round(quantityMicro × unitCostMicro / 1e12). Integer math via BigInt with a
        // half-up rounding step (add half the divisor before integer division).
        const numerator = quantityMicro * unitCostMicro;
        const divisor = 1_000_000_000_000n;
        const costMinorBig = (numerator + divisor / 2n) / divisor;
        const costMinor = Number(costMinorBig);
        const bucketDate = periodKeyToDate(g.periodKey);

        const data = {
          quantityMicro,
          unitCostMicro,
          costMinor,
          refreshRunId: runId,
          sourceHighWaterMark,
          correlationId: runId,
        };
        await tx.cogsDailyFact.upsert({
          where: {
            organizationId_bucketDate_meter: {
              organizationId,
              bucketDate,
              meter: g.meter,
            },
          },
          create: { organizationId, bucketDate, meter: g.meter, ...data },
          update: data,
        });
        totalCostMinor += costMinor;
        facts += 1;
      }
      await this.audit.record(
        MeteringEvents.cogsRefreshed({
          organizationId,
          correlationId: runId,
          refreshRunId: runId,
          factsWritten: facts,
          totalCostMinor,
        }),
        tx,
      );
    });
    return { facts, touched: true };
  }
}
