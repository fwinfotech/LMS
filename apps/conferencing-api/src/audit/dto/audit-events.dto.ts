import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsArray, IsIn, IsISO8601, IsOptional, IsString, IsUUID, MinLength } from 'class-validator';

import { CursorPaginationQueryDto } from '../../common/pagination.js';

/**
 * The opt-in support redaction view (R-G). A permitted viewer may DOWN-grade to
 * the metadata-only `support` profile to troubleshoot; a viewer can never
 * UP-grade past their role. Declared on the query DTOs so the global
 * ValidationPipe (whitelist + forbidNonWhitelisted) accepts the param.
 */
export class AuditViewQueryDto {
  @ApiPropertyOptional({ type: 'string', enum: ['support'] })
  @IsOptional()
  @IsIn(['support'])
  view?: 'support';
}

export class ListAuditEventsQueryDto extends CursorPaginationQueryDto {
  @ApiPropertyOptional({ type: 'string', enum: ['support'] })
  @IsOptional()
  @IsIn(['support'])
  view?: 'support';

  @ApiPropertyOptional({
    type: 'string',
    isArray: true,
    description: 'Catalog action(s), e.g. invitation.accepted (repeatable)',
  })
  @IsOptional()
  @Transform(({ value }) =>
    Array.isArray(value) ? value : typeof value === 'string' ? [value] : value,
  )
  @IsArray()
  @IsString({ each: true })
  action?: string[];

  @ApiPropertyOptional({ type: 'string', format: 'uuid' })
  @IsOptional()
  @IsUUID()
  actorAccountId?: string;

  @ApiPropertyOptional({ type: 'string', format: 'uuid', description: 'The acting guest' })
  @IsOptional()
  @IsUUID()
  actorGuestId?: string;

  @ApiPropertyOptional({
    type: 'string',
    description: 'A session/room reference (mediaSessionId) — events for one session',
  })
  @IsOptional()
  @IsString()
  @MinLength(1)
  sessionRef?: string;

  @ApiPropertyOptional({
    type: 'string',
    description: 'A meeting reference — events for one meeting',
  })
  @IsOptional()
  @IsString()
  @MinLength(1)
  meetingRef?: string;

  @ApiPropertyOptional({ type: 'string' })
  @IsOptional()
  @IsString()
  @MinLength(1)
  targetType?: string;

  @ApiPropertyOptional({ type: 'string' })
  @IsOptional()
  @IsString()
  @MinLength(1)
  targetId?: string;

  @ApiPropertyOptional({
    type: 'string',
    format: 'uuid',
    description:
      'Convenience: events whose target resolves to this account — powers the per-member access history (SC-010)',
  })
  @IsOptional()
  @IsUUID()
  targetAccountId?: string;

  @ApiPropertyOptional({ type: 'string', format: 'date-time' })
  @IsOptional()
  @IsISO8601()
  from?: string;

  @ApiPropertyOptional({ type: 'string', format: 'date-time' })
  @IsOptional()
  @IsISO8601()
  to?: string;
}

export class AuditActorViewDto {
  @ApiProperty({ type: 'string', enum: ['ACCOUNT', 'GUEST', 'SYSTEM'] })
  type!: 'ACCOUNT' | 'GUEST' | 'SYSTEM';

  @ApiPropertyOptional({ type: 'string', format: 'uuid' })
  accountId?: string;

  @ApiPropertyOptional({ type: 'string', format: 'uuid' })
  guestId?: string;

  @ApiPropertyOptional({ type: 'string' })
  displayName?: string;

  @ApiProperty({
    type: 'string',
    enum: ['member', 'guest', 'system'],
    description: 'FR-038 — guests visually/semantically distinguished',
  })
  kind!: 'member' | 'guest' | 'system';
}

export class AuditTargetViewDto {
  @ApiProperty({ type: 'string' })
  type!: string;

  @ApiProperty({ type: 'string' })
  id!: string;

  @ApiPropertyOptional({ type: 'string', format: 'uuid' })
  accountId?: string;

  @ApiPropertyOptional({ type: 'string' })
  displayName?: string;
}

export class AuditEventViewDto {
  @ApiProperty({ type: 'string', format: 'uuid' })
  id!: string;

  @ApiProperty({
    type: 'integer',
    description: 'The per-organization chain position (anchors the event to the verifiable chain).',
  })
  sequence!: number;

  @ApiProperty({ type: 'string' })
  action!: string;

  @ApiProperty({ type: AuditActorViewDto })
  actor!: AuditActorViewDto;

  @ApiProperty({ type: AuditTargetViewDto, nullable: true })
  target!: AuditTargetViewDto | null;

  @ApiProperty({ type: 'object', additionalProperties: true, nullable: true })
  oldValue!: Record<string, unknown> | null;

  @ApiProperty({ type: 'object', additionalProperties: true, nullable: true })
  newValue!: Record<string, unknown> | null;

  @ApiProperty({ type: 'string' })
  correlationId!: string;

  @ApiProperty({ type: 'string', format: 'date-time' })
  createdAt!: string;
}

export class AuditEventListResponseDto {
  @ApiProperty({ type: AuditEventViewDto, isArray: true })
  items!: AuditEventViewDto[];

  @ApiProperty({ type: 'string', nullable: true })
  nextCursor!: string | null;
}

// --- Chain verification (US1, contracts/audit-verify.md) ---------------------

export class VerifyChainQueryDto {
  @ApiPropertyOptional({ type: 'string', format: 'date-time' })
  @IsOptional()
  @IsISO8601()
  from?: string;

  @ApiPropertyOptional({ type: 'string', format: 'date-time' })
  @IsOptional()
  @IsISO8601()
  to?: string;
}

export class AuditChainVerificationResultDto {
  @ApiProperty({ type: 'string', enum: ['ORGANIZATION'] })
  chainScope!: 'ORGANIZATION';

  @ApiProperty({ type: 'string', nullable: true })
  organizationId!: string | null;

  @ApiProperty({ type: 'boolean' })
  intact!: boolean;

  @ApiPropertyOptional({
    type: 'integer',
    description: 'The FIRST broken sequence (when not intact).',
  })
  brokenAtSequence?: number;

  @ApiPropertyOptional({
    type: 'string',
    enum: ['HASH_MISMATCH', 'PREV_HASH_MISMATCH', 'SEQUENCE_GAP'],
  })
  reason?: 'HASH_MISMATCH' | 'PREV_HASH_MISMATCH' | 'SEQUENCE_GAP';

  @ApiProperty({ type: 'integer' })
  lastVerifiedSequence!: number;

  @ApiProperty({ type: 'string', format: 'date-time' })
  checkedAt!: string;
}

// --- Session timeline (US5, contracts/audit-timeline.md) ---------------------

export class SessionTimelineQueryDto extends CursorPaginationQueryDto {
  @ApiPropertyOptional({ type: 'string', enum: ['support'] })
  @IsOptional()
  @IsIn(['support'])
  view?: 'support';
}

export class SessionRefDto {
  @ApiProperty({ type: 'string' })
  sessionRef!: string;

  @ApiPropertyOptional({ type: 'string' })
  meetingRef?: string;
}

export class SessionTimelineResponseDto {
  @ApiProperty({ type: SessionRefDto })
  session!: SessionRefDto;

  @ApiProperty({ type: AuditEventViewDto, isArray: true })
  items!: AuditEventViewDto[];

  @ApiProperty({ type: 'string', nullable: true })
  nextCursor!: string | null;
}

// --- Filtered export (US4, contracts/audit-explorer.md) ----------------------

export class AuditExportResponseDto {
  @ApiProperty({ type: 'string', format: 'date-time' })
  exportedAt!: string;

  @ApiProperty({ type: 'string' })
  organizationId!: string;

  @ApiProperty({ type: 'object', additionalProperties: true })
  filter!: Record<string, unknown>;

  @ApiProperty({ type: AuditChainVerificationResultDto })
  verification!: AuditChainVerificationResultDto;

  @ApiProperty({ type: AuditEventViewDto, isArray: true })
  events!: AuditEventViewDto[];
}

// --- Evidence pack (US7, contracts/evidence-pack.md) -------------------------

export class RecordingAccessTrailDto {
  @ApiProperty({ type: 'string' })
  eventType!: string;

  @ApiProperty({ type: AuditActorViewDto })
  actor!: AuditActorViewDto;

  @ApiPropertyOptional({ type: 'string' })
  capability?: string;

  @ApiProperty({ type: 'string', format: 'date-time' })
  createdAt!: string;
}

export class RecordingEvidenceDto {
  @ApiProperty({ type: 'string' })
  recordingId!: string;

  @ApiProperty({ type: 'string' })
  status!: string;

  @ApiProperty({ type: AuditActorViewDto })
  startedBy!: AuditActorViewDto;

  @ApiProperty({ type: 'string', format: 'date-time' })
  startedAt!: string;

  @ApiProperty({ type: 'string', format: 'date-time', nullable: true })
  stoppedAt!: string | null;

  @ApiProperty({ type: 'string', nullable: true })
  stopReason!: string | null;

  @ApiProperty({ type: 'string', nullable: true })
  contentHash!: string | null;

  @ApiProperty({ type: 'string', format: 'date-time', nullable: true })
  integrityVerifiedAt!: string | null;

  @ApiProperty({ type: 'boolean' })
  integrityMismatch!: boolean;

  @ApiProperty({ type: RecordingAccessTrailDto, isArray: true })
  accessTrail!: RecordingAccessTrailDto[];
}

export class RecordingEvidenceSectionDto {
  @ApiProperty({ type: RecordingEvidenceDto, isArray: true })
  items!: RecordingEvidenceDto[];
}

/** The 010 file-access seam item — shape final now, empty until 010 lands. */
export class FileAccessEvidenceDto {
  @ApiProperty({ type: 'string' })
  fileRef!: string;

  @ApiProperty({ type: 'string' })
  action!: string;

  @ApiProperty({ type: AuditActorViewDto })
  actor!: AuditActorViewDto;

  @ApiProperty({ type: 'string', format: 'date-time' })
  createdAt!: string;
}

/** The 012 consent seam item — shape final now, empty until 012 lands. */
export class ConsentEvidenceDto {
  @ApiProperty({ type: 'string' })
  consentRef!: string;

  @ApiProperty({ type: 'string' })
  outcome!: string;

  @ApiProperty({ type: AuditActorViewDto })
  actor!: AuditActorViewDto;

  @ApiProperty({ type: 'string', format: 'date-time' })
  createdAt!: string;
}

export class EvidencePackResponseDto {
  @ApiProperty({ type: 'string', format: 'date-time' })
  generatedAt!: string;

  @ApiProperty({ type: 'string' })
  organizationId!: string;

  @ApiProperty({ type: SessionRefDto })
  session!: SessionRefDto;

  @ApiProperty({ type: AuditEventViewDto, isArray: true })
  timeline!: AuditEventViewDto[];

  @ApiProperty({ type: RecordingEvidenceSectionDto })
  recording!: RecordingEvidenceSectionDto;

  @ApiProperty({
    type: FileAccessEvidenceDto,
    isArray: true,
    description: 'Seam (feature 010) — empty until 010 lands.',
  })
  fileAccess!: FileAccessEvidenceDto[];

  @ApiProperty({
    type: ConsentEvidenceDto,
    isArray: true,
    description: 'Seam (feature 012) — empty until 012 lands.',
  })
  consent!: ConsentEvidenceDto[];

  @ApiProperty({ type: AuditChainVerificationResultDto })
  verification!: AuditChainVerificationResultDto;
}
