import { Inject, Injectable } from '@nestjs/common';
import type { PrismaClient } from '@repo/conferencing-db';

import { PRISMA } from '../database/database.module.js';
import type { ComputedFact } from './analytics-fact.compute.js';
import { dayKeyToDate } from './org-day.js';

/**
 * T018 — the fact writer (feature 018). Upserts one ComputedFact per
 * (organizationId, metricKey, bucketDate, dimensionKey, scopeKey) — the idempotency key — so a
 * re-run overwrites the same row (no double-counting, FR-018/SC-009). Uses the global PRISMA
 * client (the refresh job is cross-table, like the sweepers); the organizationId is written
 * explicitly per fact. NO content column exists on the model (FR-004/SC-006).
 */
@Injectable()
export class AnalyticsFactWriter {
  constructor(@Inject(PRISMA) private readonly prisma: PrismaClient) {}

  /** Upsert all computed facts for an org under one refresh run. Returns the count written. */
  async writeFacts(
    organizationId: string,
    facts: readonly ComputedFact[],
    ctx: { refreshRunId: string; sourceHighWaterMark: Date; correlationId: string },
  ): Promise<number> {
    for (const fact of facts) {
      const data = {
        numerator: fact.numerator,
        denominator: fact.denominator,
        valueNumeric: fact.valueNumeric,
        cohortSize: fact.cohortSize,
        suppressible: fact.suppressible,
        sourceHighWaterMark: ctx.sourceHighWaterMark,
        refreshRunId: ctx.refreshRunId,
        correlationId: ctx.correlationId,
      };
      await this.prisma.analyticsDailyFact.upsert({
        where: {
          organizationId_metricKey_bucketDate_dimensionKey_scopeKey: {
            organizationId,
            metricKey: fact.metricKey,
            bucketDate: dayKeyToDate(fact.bucketDate),
            dimensionKey: fact.dimensionKey,
            scopeKey: fact.scopeKey,
          },
        },
        create: {
          organizationId,
          metricKey: fact.metricKey,
          bucketDate: dayKeyToDate(fact.bucketDate),
          dimensionKey: fact.dimensionKey,
          scopeKey: fact.scopeKey,
          ...data,
        },
        update: data,
      });
    }
    return facts.length;
  }
}
