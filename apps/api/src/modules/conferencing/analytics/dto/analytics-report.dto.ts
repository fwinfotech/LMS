import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

/**
 * T020 — the shared read-endpoint response envelope (feature 018, contracts/README.md).
 *
 * A suppressed point has `suppressed: true` and OMITS `value` entirely (the number is never
 * serialized — FR-012/SC-007). Numbers are raw (the client localizes via Intl). Every property
 * carries an explicit @ApiProperty `type:` (esbuild emits no decorator metadata). NO field
 * carries content (FR-004/SC-006) — the model has no content column to project.
 */

export class AnalyticsRangeDto {
  @ApiProperty({ type: String, example: '2026-05-15', description: 'org-tz local day' })
  from!: string;

  @ApiProperty({ type: String, example: '2026-06-14', description: 'org-tz local day' })
  to!: string;
}

export class AnalyticsPointDto {
  @ApiProperty({ type: String, example: '2026-06-13', description: 'org-tz local day' })
  date!: string;

  @ApiPropertyOptional({
    type: Number,
    description: 'The metric value (omitted entirely when suppressed).',
  })
  value?: number;

  @ApiPropertyOptional({
    type: Number,
    description: 'Distinct individuals contributing (suppressible metrics only).',
  })
  cohortSize?: number;

  @ApiPropertyOptional({
    type: Boolean,
    description: 'true when suppressed for a small cohort (value is omitted).',
  })
  suppressed?: boolean;
}

export class AnalyticsSeriesDto {
  @ApiProperty({ type: String, example: 'meeting.held' })
  metricKey!: string;

  @ApiProperty({ type: String, example: '_all', description: 'breakdown axis value' })
  dimension!: string;

  @ApiProperty({ type: [AnalyticsPointDto] })
  points!: AnalyticsPointDto[];
}

export class AnalyticsTotalDto {
  @ApiProperty({ type: String, example: 'meeting.held' })
  metricKey!: string;

  @ApiPropertyOptional({ type: Number, description: 'range roll-up (omitted when suppressed)' })
  value?: number;

  @ApiPropertyOptional({ type: Number })
  cohortSize?: number;

  @ApiPropertyOptional({ type: Boolean })
  suppressed?: boolean;
}

export class AnalyticsReportDto {
  @ApiProperty({
    type: String,
    format: 'date-time',
    description: 'last successful refresh (FR-019)',
  })
  asOf!: string | null;

  @ApiProperty({ type: Number, example: 900, description: 'documented freshness bound (R2)' })
  freshnessWindowSeconds!: number;

  @ApiProperty({
    type: String,
    example: 'Asia/Kolkata',
    description: 'org calendar used for bucketing',
  })
  timezone!: string;

  @ApiProperty({ type: AnalyticsRangeDto })
  range!: AnalyticsRangeDto;

  @ApiProperty({ type: String, example: 'org', description: '"org" | "host:<accountId>"' })
  scope!: string;

  @ApiPropertyOptional({
    type: String,
    example: 'THERAPY',
    description: 'active vertical (where relevant)',
  })
  vertical?: string;

  @ApiProperty({ type: [AnalyticsSeriesDto] })
  series!: AnalyticsSeriesDto[];

  @ApiProperty({ type: [AnalyticsTotalDto] })
  totals!: AnalyticsTotalDto[];
}
