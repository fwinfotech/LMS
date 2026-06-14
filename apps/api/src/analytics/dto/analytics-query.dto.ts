import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString, Matches } from 'class-validator';

/**
 * T020 — shared analytics range/query DTO (feature 018, contracts; Article XVII).
 *
 * Every read endpoint accepts an org-tz date range: either a `preset` (last7|last30|last90) OR an
 * explicit `from`/`to` pair (`YYYY-MM-DD`, org-tz local days). class-validator behind the global
 * ValidationPipe (whitelist + forbidNonWhitelisted). The `from <= to` cross-field rule is enforced
 * in the service (→ 409 INVALID_DATE_RANGE) — never coerced (Article XII). Every property carries
 * an explicit @ApiProperty `type:` (esbuild emits no decorator metadata).
 */

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
export const RANGE_PRESETS = ['last7', 'last30', 'last90'] as const;
export type RangePreset = (typeof RANGE_PRESETS)[number];

export class AnalyticsRangeQueryDto {
  @ApiPropertyOptional({
    description: 'Convenience range (org-tz days). Use this OR from/to.',
    enum: RANGE_PRESETS,
  })
  @IsOptional()
  @IsIn(RANGE_PRESETS)
  preset?: RangePreset;

  @ApiPropertyOptional({
    description: 'Range start (org-tz local day, YYYY-MM-DD). Required if no preset.',
    type: String,
    example: '2026-05-15',
  })
  @IsOptional()
  @IsString()
  @Matches(DATE_RE, { message: 'from must be YYYY-MM-DD' })
  from?: string;

  @ApiPropertyOptional({
    description: 'Range end (org-tz local day, YYYY-MM-DD). from <= to.',
    type: String,
    example: '2026-06-14',
  })
  @IsOptional()
  @IsString()
  @Matches(DATE_RE, { message: 'to must be YYYY-MM-DD' })
  to?: string;
}

/** Usage query (US1) — the shared range only (the core metric set is fixed server-side). */
export class UsageQueryDto extends AnalyticsRangeQueryDto {}

/** Practitioner query (US2) — range + an optional hostAccountId (Owner/Admin only). */
export class PractitionerQueryDto extends AnalyticsRangeQueryDto {
  @ApiPropertyOptional({
    description:
      'Owner/Admin only: view a specific practitioner. A HOST naming another host is denied.',
    type: String,
    format: 'uuid',
  })
  @IsOptional()
  @IsString()
  hostAccountId?: string;
}

/** Revenue query (US3) — the shared range only (billing-gated at the controller). */
export class RevenueQueryDto extends AnalyticsRangeQueryDto {}

/** Compliance-summary query (FR-009) — the shared range only. */
export class ComplianceSummaryQueryDto extends AnalyticsRangeQueryDto {}
