import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsBoolean,
  IsEnum,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
} from 'class-validator';

/**
 * Feature 039 — interop IMPORT request/response DTOs (US2). The whole surface is `@OrgScoped` +
 * `@RequirePermission('interop:read'|'interop:manage')`. Every property carries an explicit
 * `@ApiProperty({ type })` (repo gotcha). The request carries the raw CSV body (validated
 * row-by-row at the boundary); the response carries ONLY ids / kind / status / counts / per-row
 * outcomes (a row sha256 + a PII-free outcome/errorCode) — NEVER the raw email/name (FR-010).
 */

export const INTEROP_IMPORT_KINDS = ['CLIENT_ROSTER', 'STUDENT_ROSTER', 'GUEST_LIST'] as const;
export type InteropImportKindDto = (typeof INTEROP_IMPORT_KINDS)[number];

export const INTEROP_IMPORT_STATUSES = ['PENDING', 'DRY_RUN', 'APPLIED', 'FAILED'] as const;
export type InteropImportStatusDto = (typeof INTEROP_IMPORT_STATUSES)[number];

export const INTEROP_ROW_OUTCOMES = ['VALID', 'INVALID', 'APPLIED', 'SKIPPED'] as const;
export type InteropRowOutcomeDto = (typeof INTEROP_ROW_OUTCOMES)[number];

/** POST /orgs/:orgId/interop/imports — run a dry-run or apply (interop:manage). */
export class CreateImportDto {
  @ApiProperty({
    type: String,
    enum: INTEROP_IMPORT_KINDS,
    description:
      'the import kind: CLIENT_ROSTER (members) | STUDENT_ROSTER (enrollments) | GUEST_LIST (guest authorizations)',
  })
  @IsEnum(INTEROP_IMPORT_KINDS)
  kind!: InteropImportKindDto;

  @ApiProperty({
    type: Boolean,
    description:
      'true = a validate-only DRY-RUN (per-row verdicts, NO writes); false = an idempotent APPLY (creates members/guests/enrollments)',
  })
  @IsBoolean()
  dryRun!: boolean;

  @ApiProperty({
    type: String,
    description:
      'the raw CSV body (a header row + data rows; validated row-by-row at the boundary)',
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(2_000_000)
  csv!: string;

  @ApiPropertyOptional({
    type: String,
    format: 'uuid',
    description:
      'STUDENT_ROSTER only: the cohort into which learners are enrolled (required for that kind)',
  })
  @IsOptional()
  @IsUUID()
  cohortId?: string;

  @ApiPropertyOptional({
    type: String,
    description:
      'GUEST_LIST only: the meeting reference the guest authorizations are scoped to (required for that kind)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  meetingRef?: string;
}

/** A per-row outcome projection (PII-minimized). */
export class ImportRowDto {
  @ApiProperty({ type: Number, description: '0-based row position in the parsed CSV' })
  rowIndex!: number;

  @ApiProperty({
    type: String,
    description: 'sha256 hex of the canonical row (PII-minimized reference)',
  })
  rowSha256!: string;

  @ApiProperty({ type: String, enum: INTEROP_ROW_OUTCOMES })
  outcome!: InteropRowOutcomeDto;

  @ApiPropertyOptional({ type: String, description: 'a PII-free validation/apply error code' })
  errorCode?: string | null;

  @ApiPropertyOptional({
    type: String,
    description: 'the created member/guest/enrollment id when APPLIED (never PII)',
  })
  createdRef?: string | null;
}

/** The import-job projection (PII-free) + its per-row report. */
export class ImportJobDto {
  @ApiProperty({ type: String, format: 'uuid' })
  id!: string;

  @ApiProperty({ type: String, enum: INTEROP_IMPORT_KINDS })
  kind!: InteropImportKindDto;

  @ApiProperty({ type: String, enum: INTEROP_IMPORT_STATUSES })
  status!: InteropImportStatusDto;

  @ApiProperty({ type: Boolean })
  dryRun!: boolean;

  @ApiProperty({
    type: String,
    description: 'sha256 hex of the parsed CSV (the idempotency natural key)',
  })
  sourceSha256!: string;

  @ApiProperty({ type: Number })
  totalRows!: number;

  @ApiProperty({ type: Number })
  validRows!: number;

  @ApiProperty({ type: Number })
  invalidRows!: number;

  @ApiProperty({ type: Number })
  appliedRows!: number;

  @ApiProperty({ type: Number })
  skippedRows!: number;

  @ApiPropertyOptional({ type: String, description: 'a PII-free reason code when FAILED' })
  failureCode?: string | null;

  @ApiProperty({ type: [ImportRowDto], description: 'the per-row outcome report' })
  rows!: ImportRowDto[];

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: string;
}

/** GET /orgs/:orgId/interop/imports — the import-job list (without the per-row report). */
export class ImportJobSummaryDto {
  @ApiProperty({ type: String, format: 'uuid' })
  id!: string;

  @ApiProperty({ type: String, enum: INTEROP_IMPORT_KINDS })
  kind!: InteropImportKindDto;

  @ApiProperty({ type: String, enum: INTEROP_IMPORT_STATUSES })
  status!: InteropImportStatusDto;

  @ApiProperty({ type: Boolean })
  dryRun!: boolean;

  @ApiProperty({ type: Number })
  totalRows!: number;

  @ApiProperty({ type: Number })
  validRows!: number;

  @ApiProperty({ type: Number })
  invalidRows!: number;

  @ApiProperty({ type: Number })
  appliedRows!: number;

  @ApiProperty({ type: Number })
  skippedRows!: number;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: string;
}

/** GET /orgs/:orgId/interop/imports — the import-job list. */
export class ImportJobListDto {
  @ApiProperty({ type: [ImportJobSummaryDto] })
  items!: ImportJobSummaryDto[];
}
