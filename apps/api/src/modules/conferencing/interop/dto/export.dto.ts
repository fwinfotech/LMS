import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';

/**
 * Feature 039 — interop EXPORT request/response DTOs (US1). The whole surface is `@OrgScoped` +
 * `@RequirePermission('interop:read'|'interop:manage')` (there is NO @Public plane — interop is
 * admin-only). Every property carries an explicit `@ApiProperty({ type })` (repo gotcha —
 * tsx/esbuild emit no decorator metadata). No DTO ever projects PII: only ids / kind / status /
 * the object-store resultRef / a sha256 / counts / a PII-free failureCode.
 */

export const INTEROP_EXPORT_KINDS = ['FHIR_BUNDLE', 'LEGAL_DMS', 'LMS_GRADE_PASSBACK'] as const;
export type InteropExportKindDto = (typeof INTEROP_EXPORT_KINDS)[number];

export const INTEROP_EXPORT_STATUSES = ['PENDING', 'COMPLETED', 'FAILED'] as const;
export type InteropExportStatusDto = (typeof INTEROP_EXPORT_STATUSES)[number];

/** POST /orgs/:orgId/interop/exports — request a vertical export (interop:manage). */
export class CreateExportDto {
  @ApiProperty({
    type: String,
    enum: INTEROP_EXPORT_KINDS,
    description:
      'the vertical export kind: FHIR_BUNDLE (therapy) | LEGAL_DMS (law) | LMS_GRADE_PASSBACK (education)',
  })
  @IsEnum(INTEROP_EXPORT_KINDS)
  kind!: InteropExportKindDto;

  @ApiPropertyOptional({
    type: String,
    description:
      "FHIR_BUNDLE only: an optional 'acct:<id>' | 'guest:<id>' subject selector (absent = the whole org clinical cohort)",
  })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  subjectKey?: string;

  @ApiPropertyOptional({
    type: String,
    format: 'uuid',
    description:
      'LEGAL_DMS only: an optional matter id selector (absent = the whole org file/matter corpus)',
  })
  @IsOptional()
  @IsUUID()
  matterId?: string;

  @ApiPropertyOptional({
    type: String,
    format: 'uuid',
    description:
      'LMS_GRADE_PASSBACK only: the cohort whose completion grades are exported (required for that kind)',
  })
  @IsOptional()
  @IsUUID()
  cohortId?: string;
}

/** The export-job projection (PII-free). */
export class ExportJobDto {
  @ApiProperty({ type: String, format: 'uuid' })
  id!: string;

  @ApiProperty({ type: String, enum: INTEROP_EXPORT_KINDS })
  kind!: InteropExportKindDto;

  @ApiProperty({ type: String, enum: INTEROP_EXPORT_STATUSES })
  status!: InteropExportStatusDto;

  @ApiPropertyOptional({
    type: String,
    description: 'the object-store key of the encrypted artifact (interop:read downloads it)',
  })
  resultRef?: string | null;

  @ApiPropertyOptional({
    type: String,
    description: 'sha256 hex of the produced artifact (integrity)',
  })
  resultSha256?: string | null;

  @ApiPropertyOptional({ type: Number, description: 'produced artifact size in bytes' })
  resultBytes?: number | null;

  @ApiPropertyOptional({ type: Number, description: 'count of exported resources (PII-free)' })
  recordCount?: number | null;

  @ApiPropertyOptional({ type: String, description: 'a PII-free reason code when FAILED' })
  failureCode?: string | null;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: string;

  @ApiPropertyOptional({ type: String, format: 'date-time' })
  completedAt?: string | null;
}

/** GET /orgs/:orgId/interop/exports — the export-job list. */
export class ExportJobListDto {
  @ApiProperty({ type: [ExportJobDto] })
  items!: ExportJobDto[];
}

/** GET /orgs/:orgId/interop/exports/:id/artifact — the downloaded artifact (PII-minimized). */
export class ExportArtifactDto {
  @ApiProperty({ type: String, format: 'uuid' })
  jobId!: string;

  @ApiProperty({ type: String, description: 'a PII-free content-type label for the artifact' })
  contentType!: string;

  @ApiProperty({ type: String, description: 'sha256 hex of the artifact (integrity)' })
  sha256!: string;

  @ApiProperty({
    type: String,
    description:
      'the artifact body (base64-encoded encrypted-at-rest bytes, decrypted on download)',
  })
  contentBase64!: string;
}
