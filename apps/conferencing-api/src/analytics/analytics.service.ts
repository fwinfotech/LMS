import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { PrismaClient, TemplateVertical } from '@repo/conferencing-db';

import { AppException } from '../common/app.exception.js';
import { API_ENV, type ApiEnv } from '../config/env.js';
import { PRISMA } from '../database/database.module.js';
import { TenantPrismaService } from '../rbac/tenant-prisma.service.js';
import type { AnalyticsRangeQueryDto } from './dto/analytics-query.dto.js';
import type {
  AnalyticsPointDto,
  AnalyticsReportDto,
  AnalyticsSeriesDto,
  AnalyticsTotalDto,
} from './dto/analytics-report.dto.js';
import {
  COMPLIANCE_METRICS,
  CORE_USAGE_METRICS,
  metricDefinition,
  type MetricKey,
  PRACTITIONER_BASE_METRICS,
  REVENUE_METRICS,
} from './metric-definitions.js';
import { dateToDayKey, dayKeyToDate, localDayKey, presetRange } from './org-day.js';
import { OrgVerticalResolver } from './org-vertical.resolver.js';
import { applySuppression, type ResidualChild, suppressResiduals } from './suppression.js';
import { reportSetFor } from './vertical-report-set.registry.js';

export const FRESHNESS_WINDOW_SECONDS = 900;

/** A resolved scope for a report: org-wide or a single host's own-scope facts. */
export type AnalyticsScope = { kind: 'org' } | { kind: 'host'; hostAccountId: string };

/** A resolved org-tz day range. */
export interface ResolvedRange {
  from: string;
  to: string;
}

/**
 * T022 — the core read/assembly service (feature 018). Reads ONLY AnalyticsDailyFact (never the
 * hot operational tables, FR-005), scope-filtered (org vs host:<id>), suppression-applied (R5),
 * with asOf = the latest SUCCEEDED refresh finishedAt + freshnessWindowSeconds=900. Throws
 * INVALID_DATE_RANGE (409) on from > to. Used by every read controller and the export service.
 */
@Injectable()
export class AnalyticsService {
  constructor(
    private readonly tenantPrisma: TenantPrismaService,
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(API_ENV) private readonly env: ApiEnv,
    private readonly verticalResolver: OrgVerticalResolver,
  ) {}

  // --- range / freshness helpers --------------------------------------------------------------

  async orgTimezone(organizationId: string): Promise<string> {
    const org = await this.prisma.organization.findUnique({
      where: { id: organizationId },
      select: { defaultTimezone: true },
    });
    return org?.defaultTimezone ?? 'Asia/Kolkata';
  }

  /** Resolve preset|from|to into an org-tz day range; 409 on from > to (never coerced). */
  resolveRange(query: AnalyticsRangeQueryDto, timezone: string, now = new Date()): ResolvedRange {
    if (query.preset !== undefined) {
      return presetRange(query.preset, now, timezone);
    }
    const to = query.to ?? localDayKey(now, timezone);
    const from = query.from ?? presetRange('last30', now, timezone).from;
    if (from > to) {
      throw new AppException(
        HttpStatus.CONFLICT,
        'INVALID_DATE_RANGE',
        'from must be on or before to',
      );
    }
    return { from, to };
  }

  /** The latest SUCCEEDED refresh finishedAt (the global "as of"). */
  async asOf(): Promise<string | null> {
    const run = await this.prisma.analyticsRefreshRun.findFirst({
      where: { status: 'SUCCEEDED', finishedAt: { not: null } },
      orderBy: { finishedAt: 'desc' },
      select: { finishedAt: true },
    });
    return run?.finishedAt?.toISOString() ?? null;
  }

  // --- the read primitive: facts → suppression-applied series/totals --------------------------

  /**
   * Read facts for a scope+metric set+range, apply suppression, build the report DTO. Reads ONLY
   * AnalyticsDailyFact (FR-005). For the per-room dimension (room.occupancy) every dimension is
   * returned; all other metrics use `_all`.
   */
  async buildReport(params: {
    organizationId: string;
    scope: AnalyticsScope;
    metrics: readonly MetricKey[];
    range: ResolvedRange;
    timezone: string;
    vertical?: TemplateVertical;
  }): Promise<AnalyticsReportDto> {
    const { organizationId, scope, metrics, range, timezone } = params;
    const scopeKey = scope.kind === 'org' ? 'org' : `host:${scope.hostAccountId}`;
    const k = this.env.analyticsMinCohortSize;

    const facts = await this.tenantPrisma.tenant.analyticsDailyFact.findMany({
      where: {
        organizationId,
        scopeKey,
        metricKey: { in: [...metrics] },
        bucketDate: { gte: dayKeyToDate(range.from), lte: dayKeyToDate(range.to) },
      },
      select: {
        metricKey: true,
        dimensionKey: true,
        bucketDate: true,
        numerator: true,
        denominator: true,
        valueNumeric: true,
        cohortSize: true,
        suppressible: true,
      },
      orderBy: [{ metricKey: 'asc' }, { dimensionKey: 'asc' }, { bucketDate: 'asc' }],
    });

    // Group facts by metricKey + dimension.
    const grouped = new Map<string, typeof facts>();
    for (const f of facts) {
      const key = `${f.metricKey}|${f.dimensionKey}`;
      const arr = grouped.get(key) ?? [];
      arr.push(f);
      grouped.set(key, arr);
    }

    const series: AnalyticsSeriesDto[] = [];
    // Totals: aggregate per metricKey (sum counts; ratio-of-sums for rates), suppression-applied.
    const totalAcc = new Map<
      string,
      {
        numerator: number;
        denominator: number;
        value: number;
        cohort: number;
        suppressible: boolean;
        kind: 'COUNT' | 'RATE';
      }
    >();

    for (const metricKey of metrics) {
      const def = metricDefinition(metricKey);
      // For each dimension present for this metric, build a series.
      const dims = [...grouped.entries()].filter(([key]) => key.startsWith(`${metricKey}|`));
      for (const [, dimFacts] of dims) {
        const first = dimFacts[0];
        if (first === undefined) continue;
        const points: AnalyticsPointDto[] = dimFacts.map((f) => {
          const result = applySuppression(
            {
              value: f.valueNumeric,
              suppressible: f.suppressible,
              cohortSize: f.suppressible ? f.cohortSize : undefined,
            },
            k,
          );
          if (result.suppressed) {
            return { date: dateToDayKey(f.bucketDate), suppressed: true };
          }
          const point: AnalyticsPointDto = { date: dateToDayKey(f.bucketDate) };
          if (result.value !== null) point.value = result.value;
          if (f.suppressible) point.cohortSize = f.cohortSize;
          return point;
        });
        series.push({ metricKey, dimension: first.dimensionKey, points });
      }

      // Totals aggregation across all dimensions/days for this metric.
      let acc = totalAcc.get(metricKey);
      if (acc === undefined) {
        acc = {
          numerator: 0,
          denominator: 0,
          value: 0,
          cohort: 0,
          suppressible: def.suppressible,
          kind: def.kind,
        };
        totalAcc.set(metricKey, acc);
      }
      for (const [, dimFacts] of dims) {
        for (const f of dimFacts) {
          acc.numerator += f.numerator ?? 0;
          acc.denominator += f.denominator ?? 0;
          acc.value += f.valueNumeric ?? 0;
          acc.cohort = Math.max(acc.cohort, f.cohortSize); // peak cohort across days (conservative)
        }
      }
    }

    const totals: AnalyticsTotalDto[] = [];
    for (const metricKey of metrics) {
      const acc = totalAcc.get(metricKey);
      if (acc === undefined) {
        totals.push({ metricKey });
        continue;
      }
      const rawValue =
        acc.kind === 'RATE'
          ? acc.denominator > 0
            ? acc.numerator / acc.denominator
            : null
          : acc.value;
      const result = applySuppression(
        {
          value: rawValue,
          suppressible: acc.suppressible,
          cohortSize: acc.suppressible ? acc.cohort : undefined,
        },
        k,
      );
      if (result.suppressed) {
        totals.push({ metricKey, suppressed: true });
      } else {
        const total: AnalyticsTotalDto = { metricKey };
        if (result.value !== null) total.value = result.value;
        if (acc.suppressible) total.cohortSize = acc.cohort;
        totals.push(total);
      }
    }

    // Anti-differencing: when a metric has a shown total and per-dimension child series (e.g.
    // room.occupancy per room), suppress the residual so a small child cannot be reconstructed.
    this.applyAntiDifferencing(series, totals);

    const report: AnalyticsReportDto = {
      asOf: await this.asOf(),
      freshnessWindowSeconds: FRESHNESS_WINDOW_SECONDS,
      timezone,
      range: { from: range.from, to: range.to },
      scope: scopeKey,
      series,
      totals,
    };
    if (params.vertical !== undefined) report.vertical = params.vertical;
    return report;
  }

  /**
   * Anti-differencing across a metric's per-dimension totals (FR-013/US6-AS5). For each metric
   * whose overall total is shown and which has multiple dimension series, if exactly one
   * dimension's roll-up is suppressed, suppress the largest shown dimension's roll-up too. Applied
   * to the per-dimension LAST point as a representative (the series themselves stay per-day).
   */
  private applyAntiDifferencing(series: AnalyticsSeriesDto[], totals: AnalyticsTotalDto[]): void {
    const byMetric = new Map<string, AnalyticsSeriesDto[]>();
    for (const s of series) {
      const arr = byMetric.get(s.metricKey) ?? [];
      arr.push(s);
      byMetric.set(s.metricKey, arr);
    }
    for (const total of totals) {
      const parentShown = total.suppressed !== true;
      const dims = byMetric.get(total.metricKey);
      if (dims === undefined || dims.length < 2) continue;
      // Build residual children from each dimension's summed shown value.
      const children: ResidualChild[] = dims.map((dim) => {
        const anySuppressed = dim.points.some((p) => p.suppressed === true);
        const sum = dim.points.reduce((acc, p) => acc + (p.value ?? 0), 0);
        return {
          dimensionKey: dim.dimension,
          result: anySuppressed ? { suppressed: true } : { suppressed: false, value: sum },
        };
      });
      const adjusted = suppressResiduals(parentShown, children);
      // Apply any NEW suppression back onto the corresponding series' points.
      for (let i = 0; i < adjusted.length; i += 1) {
        const before = children[i];
        const after = adjusted[i];
        const dim = dims[i];
        if (before === undefined || after === undefined || dim === undefined) continue;
        if (!before.result.suppressed && after.result.suppressed) {
          dim.points = dim.points.map((p) => ({ date: p.date, suppressed: true }));
        }
      }
    }
  }

  // --- per-report assemblies -----------------------------------------------------------------

  /** US1 — org-wide core usage metric set. */
  async usage(
    organizationId: string,
    range: ResolvedRange,
    timezone: string,
  ): Promise<AnalyticsReportDto> {
    return this.buildReport({
      organizationId,
      scope: { kind: 'org' },
      metrics: CORE_USAGE_METRICS,
      range,
      timezone,
    });
  }

  /** US2 — practitioner own-scope productivity, with the vertical-emphasized own metric. */
  async practitioner(
    organizationId: string,
    hostAccountId: string,
    range: ResolvedRange,
    timezone: string,
  ): Promise<AnalyticsReportDto> {
    const vertical = await this.verticalResolver.resolve(organizationId);
    const emphasized = reportSetFor(vertical).emphasizedOwnMetric;
    const metrics: MetricKey[] = [...PRACTITIONER_BASE_METRICS];
    if (!metrics.includes(emphasized)) metrics.push(emphasized);
    return this.buildReport({
      organizationId,
      scope: { kind: 'host', hostAccountId },
      metrics,
      range,
      timezone,
      vertical,
    });
  }

  /** US3 — revenue per active seat (billing-derived, org-scope). */
  async revenue(
    organizationId: string,
    range: ResolvedRange,
    timezone: string,
  ): Promise<AnalyticsReportDto> {
    return this.buildReport({
      organizationId,
      scope: { kind: 'org' },
      metrics: REVENUE_METRICS,
      range,
      timezone,
    });
  }

  /** US5 — vertical-specific report set over the shared facts (org-wide or host own-scope). */
  async vertical(
    organizationId: string,
    scope: AnalyticsScope,
    vertical: TemplateVertical,
    range: ResolvedRange,
    timezone: string,
  ): Promise<AnalyticsReportDto> {
    const metrics = reportSetFor(vertical).metrics;
    return this.buildReport({
      organizationId,
      scope,
      metrics,
      range,
      timezone,
      vertical,
    });
  }

  /** FR-009 — read-only org compliance roll-up over existing signals. */
  async complianceSummary(
    organizationId: string,
    range: ResolvedRange,
    timezone: string,
  ): Promise<AnalyticsReportDto> {
    return this.buildReport({
      organizationId,
      scope: { kind: 'org' },
      metrics: COMPLIANCE_METRICS,
      range,
      timezone,
    });
  }
}
