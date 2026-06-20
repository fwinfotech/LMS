import { Inject, Injectable } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { Prisma, type PrismaClient } from '@repo/database';
import { correlationId } from '@repo/shared';
import { Logger } from 'nestjs-pino';
import { API_ENV, type ApiEnv } from '../config/env.js';
import { PRISMA } from '../database/database.module.js';
import { MeteredUsageRecorder } from './metered-usage-recorder.service.js';

type UsageMeterValue =
  | 'SFU_PARTICIPANT_MINUTES'
  | 'RECORDING_GB_STORED'
  | 'AI_TRANSCRIPTION_TOKENS';

/** UTC-month bucket key 'YYYY-MM' (the metering period). */
function periodKeyOf(at: Date): string {
  return at.toISOString().slice(0, 7);
}

interface MeterRunSummary {
  facts: number;
  byMeter: Record<UsageMeterValue, number>;
}

/**
 * Feature 040 (T007) — the UsageMeterSweeper: the server-authoritative, idempotent usage-metering
 * sweep (FR-003/FR-004, Article X — mirrors the 018 analytics-refresh + 015 trial sweepers). On
 * @Cron(EVERY_10_MINUTES) when USAGE_METER_SWEEP_ENABLED, it records APPEND-ONLY MeteredUsage
 * facts for the three cost drivers, computing them from EXISTING persisted source rows via the
 * GLOBAL Prisma client (the 018 cross-table precedent — NO import of media/recording/transcription
 * modules, cycle-free):
 *   - SFU_PARTICIPANT_MINUTES = sum of completed ParticipantMediaState presence minutes
 *     (joinedAt → leftAt|droppedAt), bucketed by the presence-end month;
 *   - RECORDING_GB_STORED = sum of FINALIZED Recording.sizeBytes (×1e6/GiB micro-units),
 *     bucketed by the stop month;
 *   - AI_TRANSCRIPTION_TOKENS = a PROXY token count from FINALIZED AiTranscriptionSession
 *     (until 033 persists real token counts — a flagged follow-up behind this same seam).
 *
 * WATERMARK + idempotency: each run processes source rows whose `updatedAt` is in the window
 * (lastWatermark, ranAt], claims the changed orgs with FOR UPDATE SKIP LOCKED (overlapping ticks
 * never double-handle), and writes one INCREMENTAL counter per (org, meter, period) with a
 * deterministic sourceRef = the window high-water ISO. Re-running the SAME window writes the SAME
 * sourceRef → a caught-P2002 no-op (SC-001); a missed run is reconciled by the next (it re-claims
 * everything past the watermark). The COGS read-model SUMs the per-period rows.
 *
 * The @Cron is gated by USAGE_METER_SWEEP_ENABLED (OFF in dev/test; the AppModule disables ALL
 * crons under NODE_ENV=test anyway); tests invoke meterDue() directly (timing-independent).
 */
@Injectable()
export class UsageMeterSweeper {
  /** Bytes per GiB — the RECORDING_GB_STORED micro-unit is (bytes / GiB) × 1e6. */
  private static readonly BYTES_PER_GIB = 1_073_741_824;

  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(API_ENV) private readonly env: ApiEnv,
    private readonly recorder: MeteredUsageRecorder,
    private readonly logger: Logger,
  ) {}

  @Cron(CronExpression.EVERY_10_MINUTES)
  async cron(): Promise<void> {
    if (!this.env.usageMeterSweepEnabled) return;
    await this.meterDue();
  }

  /**
   * The directly-invokable metering pass (Article X). `from` bounds the window's lower edge so a
   * test can meter only freshly-seeded source rows on the shared dev DB (the production-incremental
   * behavior — re-claim everything strictly after the watermark — not a test-only special case).
   * `at` is the run instant (the window's high-water).
   */
  async meterDue(
    options: { from?: Date; at?: Date; organizationId?: string } = {},
  ): Promise<MeterRunSummary> {
    const ranAt = options.at ?? new Date();
    const watermark = options.from ?? null;
    const runCid = correlationId();

    const orgIds = await this.claimChangedOrgs(watermark, ranAt, options.organizationId);

    const summary: MeterRunSummary = {
      facts: 0,
      byMeter: {
        SFU_PARTICIPANT_MINUTES: 0,
        RECORDING_GB_STORED: 0,
        AI_TRANSCRIPTION_TOKENS: 0,
      },
    };

    // The deterministic per-window source ref (idempotency discriminator): re-running the SAME
    // window writes the SAME ref → P2002 no-op (SC-001).
    const sourceRef = `meter@${ranAt.toISOString()}`;

    for (const organizationId of orgIds) {
      await this.prisma.$transaction(async (tx) => {
        const buckets = await this.computeOrgBuckets(tx, organizationId, watermark, ranAt);
        for (const [key, quantityMicro] of buckets) {
          if (quantityMicro <= 0n) continue;
          const [meter, periodKey] = key.split('|') as [UsageMeterValue, string];
          const written = await this.recorder.record(tx, {
            organizationId,
            meter,
            periodKey,
            quantityMicro,
            sourceRef,
            correlationId: runCid,
          });
          if (written) {
            summary.facts += 1;
            summary.byMeter[meter] += 1;
          }
        }
      });
    }

    this.logger.log(
      {
        sweeper: 'usage-meter',
        ranAt: ranAt.toISOString(),
        orgs: orgIds.length,
        facts: summary.facts,
      },
      'sweeper heartbeat',
    );
    return summary;
  }

  /**
   * Orgs with source activity changed in (watermark, ranAt], claimed FOR UPDATE SKIP LOCKED so
   * overlapping ticks never double-handle the same org. When `organizationId` is supplied the claim
   * is restricted to that org (deterministic single-org metering for tests).
   */
  private async claimChangedOrgs(
    watermark: Date | null,
    ranAt: Date,
    organizationId?: string,
  ): Promise<string[]> {
    if (organizationId !== undefined) return [organizationId];
    const where: Prisma.ParticipantMediaStateWhereInput = {
      updatedAt: { ...(watermark !== null ? { gt: watermark } : {}), lte: ranAt },
    };
    const recWhere: Prisma.RecordingWhereInput = {
      updatedAt: { ...(watermark !== null ? { gt: watermark } : {}), lte: ranAt },
    };
    const aiWhere: Prisma.AiTranscriptionSessionWhereInput = {
      updatedAt: { ...(watermark !== null ? { gt: watermark } : {}), lte: ranAt },
    };
    const [pms, rec, ai] = await Promise.all([
      this.prisma.participantMediaState.groupBy({ by: ['organizationId'], where }),
      this.prisma.recording.groupBy({ by: ['organizationId'], where: recWhere }),
      this.prisma.aiTranscriptionSession.groupBy({ by: ['organizationId'], where: aiWhere }),
    ]);
    const orgs = new Set<string>([
      ...pms.map((r) => r.organizationId),
      ...rec.map((r) => r.organizationId),
      ...ai.map((r) => r.organizationId),
    ]);
    if (orgs.size === 0) return [];
    const ids = [...orgs];
    return this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<{ id: string }[]>(
        Prisma.sql`SELECT "id" FROM "Organization" WHERE "id" IN (${Prisma.join(ids)})
          ORDER BY "createdAt" ASC FOR UPDATE SKIP LOCKED`,
      );
      return rows.map((r) => r.id);
    });
  }

  /**
   * Compute, for ONE org, the incremental per-(meter, period) micro-unit quantities over the
   * source rows in (watermark, ranAt]. Keyed 'METER|YYYY-MM'. Reads source tables via the caller's
   * tx (the global client). PII-free aggregates only.
   */
  private async computeOrgBuckets(
    tx: Prisma.TransactionClient,
    organizationId: string,
    watermark: Date | null,
    ranAt: Date,
  ): Promise<Map<string, bigint>> {
    const buckets = new Map<string, bigint>();
    const bump = (meter: UsageMeterValue, periodKey: string, q: bigint): void => {
      const key = `${meter}|${periodKey}`;
      buckets.set(key, (buckets.get(key) ?? 0n) + q);
    };
    const windowFilter = {
      ...(watermark !== null ? { gt: watermark } : {}),
      lte: ranAt,
    };

    // --- SFU_PARTICIPANT_MINUTES (completed ParticipantMediaState presences) ----------------
    const presences = await tx.participantMediaState.findMany({
      where: {
        organizationId,
        updatedAt: windowFilter,
        OR: [{ leftAt: { not: null } }, { droppedAt: { not: null } }],
      },
      select: { joinedAt: true, leftAt: true, droppedAt: true },
    });
    for (const p of presences) {
      const endedAt = p.leftAt ?? p.droppedAt;
      if (endedAt === null) continue;
      const minutes = Math.max(
        0,
        Math.round((endedAt.getTime() - p.joinedAt.getTime()) / 60_000),
      );
      if (minutes > 0) {
        bump('SFU_PARTICIPANT_MINUTES', periodKeyOf(endedAt), BigInt(minutes));
      }
    }

    // --- RECORDING_GB_STORED (FINALIZED Recording.sizeBytes → GiB × 1e6 micro-units) --------
    const recordings = await tx.recording.findMany({
      where: {
        organizationId,
        status: 'FINALIZED',
        sizeBytes: { not: null },
        updatedAt: windowFilter,
      },
      select: { sizeBytes: true, stoppedAt: true, startedAt: true },
    });
    for (const r of recordings) {
      if (r.sizeBytes === null) continue;
      const at = r.stoppedAt ?? r.startedAt;
      // micro-GiB = bytes × 1e6 / BYTES_PER_GIB (integer; sub-GB precision preserved).
      const microGb =
        (BigInt(r.sizeBytes) * 1_000_000n) / BigInt(UsageMeterSweeper.BYTES_PER_GIB);
      if (microGb > 0n) bump('RECORDING_GB_STORED', periodKeyOf(at), microGb);
    }

    // --- AI_TRANSCRIPTION_TOKENS (PROXY from FINALIZED AiTranscriptionSession) --------------
    // Until 033 persists real token counts, a finalized transcription contributes a flat proxy
    // count (a flagged follow-up behind this same seam — the meter + COGS attribution are real).
    const transcriptions = await tx.aiTranscriptionSession.findMany({
      where: {
        organizationId,
        status: 'FINALIZED',
        updatedAt: windowFilter,
      },
      select: { createdAt: true, updatedAt: true },
    });
    const PROXY_TOKENS_PER_SESSION = 1000n;
    for (const t of transcriptions) {
      bump('AI_TRANSCRIPTION_TOKENS', periodKeyOf(t.updatedAt), PROXY_TOKENS_PER_SESSION);
    }

    return buckets;
  }
}
