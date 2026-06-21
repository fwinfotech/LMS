import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

import { MAX_PAGE_LIMIT } from '../../common/pagination.js';

/**
 * Feature 036 — matter / exhibit / certification DTOs (US1…US5). The whole surface is
 * `@OrgScoped` + `@RequirePermission('matter:read'|'matter:manage')` (there is NO @Public plane —
 * matters are staff-authored). Every property carries an explicit `@ApiProperty({ type })` (repo
 * gotcha — tsx/esbuild emit no decorator metadata). No DTO ever projects a case party's name, a
 * privileged body, or any content beyond an i18n key / a business label / a contentHash.
 */

// --- wire enums --------------------------------------------------------------

export const MATTER_STATUSES = ['OPEN', 'CLOSED'] as const;
export type MatterStatusDto = (typeof MATTER_STATUSES)[number];

export const MATTER_LINK_TYPES = [
  'MEETING',
  'RECORDING',
  'FILE',
  'MEDIA_SESSION',
  'SEALED_SESSION',
] as const;
export type MatterLinkTypeDto = (typeof MATTER_LINK_TYPES)[number];

export const EXHIBIT_SOURCE_TYPES = ['RECORDING', 'FILE'] as const;
export type ExhibitSourceTypeDto = (typeof EXHIBIT_SOURCE_TYPES)[number];

// --- request shapes (class-validator) ----------------------------------------

/** POST /orgs/:orgId/matters — create a matter (idempotent on caseNumber). */
export class CreateMatterDto {
  @ApiProperty({ type: String, description: 'the client-supplied case number (unique per org)' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  caseNumber!: string;

  @ApiProperty({
    type: String,
    description: 'a business label for the matter (no privileged content)',
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(300)
  title!: string;
}

/** PATCH /orgs/:orgId/matters/:id — update a matter's editable fields. */
export class UpdateMatterDto {
  @ApiPropertyOptional({ type: String, description: 'a business label for the matter' })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(300)
  title?: string;
}

/** POST /orgs/:orgId/matters/:id/links — link a target to a matter (idempotent). */
export class CreateMatterLinkDto {
  @ApiProperty({ enum: MATTER_LINK_TYPES, description: 'the polymorphic target kind' })
  @IsEnum(MATTER_LINK_TYPES)
  linkType!: MatterLinkTypeDto;

  @ApiProperty({ type: String, format: 'uuid', description: 'the ownership-verified target id' })
  @IsString()
  @IsNotEmpty()
  targetId!: string;
}

/** POST /orgs/:orgId/matters/:id/exhibits — introduce an exhibit (next gap-free number). */
export class IntroduceExhibitDto {
  @ApiProperty({ enum: EXHIBIT_SOURCE_TYPES, description: 'the source kind (recording | file)' })
  @IsEnum(EXHIBIT_SOURCE_TYPES)
  sourceType!: ExhibitSourceTypeDto;

  @ApiProperty({ type: String, format: 'uuid', description: 'the recording / file id introduced' })
  @IsString()
  @IsNotEmpty()
  sourceId!: string;

  @ApiProperty({
    type: String,
    description: 'a business label for the exhibit (no privileged content)',
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(300)
  title!: string;
}

/** POST /orgs/:orgId/matters/:id/certifications — certify a recording §65B. */
export class CertifyRecordingDto {
  @ApiProperty({ type: String, format: 'uuid', description: 'the FINALIZED recording to certify' })
  @IsString()
  @IsNotEmpty()
  recordingId!: string;

  @ApiPropertyOptional({
    type: String,
    description: 'an i18n key / a short PII-free §65B statement label (never content)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  statementRef?: string;
}

/** POST /orgs/:orgId/matters/:id/legal-hold — bulk-place a hold across the matter. */
export class BulkPlaceLegalHoldDto {
  @ApiPropertyOptional({
    type: String,
    description: 'a PII-light reason recorded on each placed hold (never blocks)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}

/** GET /orgs/:orgId/matters — list query. */
export class ListMattersQueryDto {
  @ApiPropertyOptional({ enum: MATTER_STATUSES })
  @IsOptional()
  @IsEnum(MATTER_STATUSES)
  status?: MatterStatusDto;

  @ApiPropertyOptional({ type: Number, default: 25, maximum: MAX_PAGE_LIMIT })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MAX_PAGE_LIMIT)
  limit?: number;

  @ApiPropertyOptional({ type: String })
  @IsOptional()
  @IsString()
  cursor?: string;
}

// --- response shapes ---------------------------------------------------------

/** MatterDto — the matter record (PII-light: title is a business label). */
export class MatterDto {
  @ApiProperty({ type: String, format: 'uuid' })
  id!: string;

  @ApiProperty({ type: String })
  caseNumber!: string;

  @ApiProperty({
    type: String,
    description: 'server-authoritative gap-free reference (MAT/YYYY/NNNNNN)',
  })
  referenceNumber!: string;

  @ApiProperty({ type: String })
  title!: string;

  @ApiProperty({ enum: MATTER_STATUSES })
  status!: MatterStatusDto;

  @ApiProperty({ type: Number, description: 'the count of exhibits introduced so far' })
  exhibitCount!: number;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: string;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  closedAt!: string | null;
}

/** MatterListDto — a page of matters. */
export class MatterListDto {
  @ApiProperty({ type: [MatterDto] })
  items!: MatterDto[];

  @ApiProperty({ type: String, nullable: true })
  nextCursor!: string | null;
}

/** MatterLinkDto — a polymorphic link. */
export class MatterLinkDto {
  @ApiProperty({ type: String, format: 'uuid' })
  id!: string;

  @ApiProperty({ enum: MATTER_LINK_TYPES })
  linkType!: MatterLinkTypeDto;

  @ApiProperty({ type: String, format: 'uuid' })
  targetId!: string;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: string;
}

/** MatterLinkListDto — a matter's links. */
export class MatterLinkListDto {
  @ApiProperty({ type: [MatterLinkDto] })
  items!: MatterLinkDto[];
}

/** ExhibitDto — an introduced exhibit (gap-free per-matter number + source hash). */
export class ExhibitDto {
  @ApiProperty({ type: String, format: 'uuid' })
  id!: string;

  @ApiProperty({ type: Number, description: 'the gap-free, sequential per-matter exhibit number' })
  exhibitNumber!: number;

  @ApiProperty({ type: String, description: 'the rendered mark (EX-001)' })
  exhibitMark!: string;

  @ApiProperty({ enum: EXHIBIT_SOURCE_TYPES })
  sourceType!: ExhibitSourceTypeDto;

  @ApiProperty({ type: String, format: 'uuid' })
  sourceId!: string;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'the snapshotted source integrity hash',
  })
  sourceContentHash!: string | null;

  @ApiProperty({ type: String })
  title!: string;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: string;
}

/** ExhibitListDto — a matter's exhibits, ordered by number. */
export class ExhibitListDto {
  @ApiProperty({ type: [ExhibitDto] })
  items!: ExhibitDto[];
}

/** RecordingCertificationDto — a §65B certification (PII-free: contentHash only). */
export class RecordingCertificationDto {
  @ApiProperty({ type: String, format: 'uuid' })
  id!: string;

  @ApiProperty({ type: String, format: 'uuid' })
  recordingId!: string;

  @ApiProperty({ type: String, description: 'the snapshotted recording contentHash (sha256 hex)' })
  contentHash!: string;

  @ApiProperty({ type: String, nullable: true, description: 'i18n key / §65B statement label' })
  statementRef!: string | null;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: string;
}

/** RecordingCertificationListDto — a matter's certifications. */
export class RecordingCertificationListDto {
  @ApiProperty({ type: [RecordingCertificationDto] })
  items!: RecordingCertificationDto[];
}

/** BulkLegalHoldResultDto — the bulk-place summary (US4/SC-005). */
export class BulkLegalHoldResultDto {
  @ApiProperty({ type: Number, description: 'the number of in-scope link targets considered' })
  scopeCount!: number;

  @ApiProperty({ type: Number, description: 'the number of holds placed/confirmed (idempotent)' })
  placedCount!: number;
}
