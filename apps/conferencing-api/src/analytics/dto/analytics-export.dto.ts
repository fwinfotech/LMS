import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { TemplateVertical } from '@repo/conferencing-db';
import { IsIn, IsOptional, IsString, Matches } from 'class-validator';

import { RANGE_PRESETS, type RangePreset } from './analytics-query.dto.js';
import { VERTICAL_VALUES } from './vertical-query.dto.js';

/**
 * T020 — the audited-export request DTO (feature 018, contracts/export.md, US4).
 *
 * Mirrors the read range DTO plus the report kind + format + (for PRACTITIONER/VERTICAL) the
 * scope/vertical selectors. The same scope rules as the matching read apply at the controller;
 * a cross-scope / billing-gated request → 403 ANALYTICS_SCOPE_DENIED.
 */

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export const REPORT_KINDS = ['USAGE', 'PRACTITIONER', 'REVENUE', 'VERTICAL', 'COMPLIANCE'] as const;
export type ReportKind = (typeof REPORT_KINDS)[number];

export const EXPORT_FORMATS = ['csv', 'pdf'] as const;
export type ExportFormat = (typeof EXPORT_FORMATS)[number];

export class AnalyticsExportRequestDto {
  @ApiProperty({ enum: REPORT_KINDS, description: 'which report to export' })
  @IsIn(REPORT_KINDS)
  reportKind!: ReportKind;

  @ApiProperty({ enum: EXPORT_FORMATS, description: 'artifact format' })
  @IsIn(EXPORT_FORMATS)
  format!: ExportFormat;

  @ApiPropertyOptional({ enum: RANGE_PRESETS, description: 'convenience range (org-tz days)' })
  @IsOptional()
  @IsIn(RANGE_PRESETS)
  preset?: RangePreset;

  @ApiPropertyOptional({ type: String, example: '2026-05-15' })
  @IsOptional()
  @IsString()
  @Matches(DATE_RE, { message: 'from must be YYYY-MM-DD' })
  from?: string;

  @ApiPropertyOptional({ type: String, example: '2026-06-14' })
  @IsOptional()
  @IsString()
  @Matches(DATE_RE, { message: 'to must be YYYY-MM-DD' })
  to?: string;

  @ApiPropertyOptional({ type: String, format: 'uuid', description: 'PRACTITIONER by Owner/Admin' })
  @IsOptional()
  @IsString()
  hostAccountId?: string;

  @ApiPropertyOptional({ enum: VERTICAL_VALUES, description: 'VERTICAL report set override' })
  @IsOptional()
  @IsIn(VERTICAL_VALUES)
  vertical?: TemplateVertical;
}
