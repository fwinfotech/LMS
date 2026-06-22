import { ApiProperty } from '@nestjs/swagger';
import { IsIn, IsNotEmpty, IsString } from 'class-validator';

/**
 * T026/T038/T052 — recording DTOs (contracts/recording-session.md +
 * recording-access.md). The public host/participant/access surfaces are
 * `@Public()`, the session token verified in-handler via TokenService (the
 * 004/005/006/007 pattern); never `@OrgScoped`. The admin library/access-log reads
 * are `@OrgScoped` + `@RequirePermission('recording:read')`. Every property carries
 * an explicit `@ApiProperty({ type })` (repo gotcha — tsx/esbuild emit no decorator
 * metadata). Wire enums mirror the Prisma enums. No DTO ever projects a token,
 * storage credential, or media content (FR-018/FR-026).
 */

// --- wire enums --------------------------------------------------------------

export const RECORDING_STATUSES = [
  'PENDING',
  'ACTIVE',
  'FINALIZED',
  'FAILED',
  'DELETED_BY_RETENTION',
] as const;
export type RecordingStatusDto = (typeof RECORDING_STATUSES)[number];

export const RECORDING_STOP_REASONS = [
  'HOST_STOPPED',
  'HOST_DISCONNECT',
  'SESSION_ENDED',
  'EGRESS_FAILED',
  'SYSTEM',
] as const;
export type RecordingStopReasonDto = (typeof RECORDING_STOP_REASONS)[number];

export const RECORDING_ACCESS_CAPABILITIES = ['VIEW', 'DOWNLOAD'] as const;
export type RecordingAccessCapabilityDto = (typeof RECORDING_ACCESS_CAPABILITIES)[number];

export const RECORDING_ACCESS_EVENT_TYPES = [
  'URL_ISSUED',
  'VIEWED',
  'DOWNLOADED',
  'ACCESS_DENIED',
] as const;
export type RecordingAccessEventTypeDto = (typeof RECORDING_ACCESS_EVENT_TYPES)[number];

// --- request shapes (class-validator) ----------------------------------------

/** POST /session/:meetingId/recording/start — host-only, consent-gated. */
export class StartRecordingDto {
  @ApiProperty({ type: String, description: 'the 002 meeting_host session token (in-body)' })
  @IsString()
  @IsNotEmpty()
  sessionToken!: string;
}

/** POST /session/:meetingId/recording/stop — host-only. */
export class StopRecordingDto {
  @ApiProperty({ type: String, description: 'the 002 meeting_host session token (in-body)' })
  @IsString()
  @IsNotEmpty()
  sessionToken!: string;
}

/** POST /recordings/:recordingId/access — issue a signed access URL (default-deny). */
export class IssueAccessDto {
  @ApiProperty({ type: String, description: 'the caller session token (in-body)' })
  @IsString()
  @IsNotEmpty()
  sessionToken!: string;

  @ApiProperty({ enum: RECORDING_ACCESS_CAPABILITIES })
  @IsIn(RECORDING_ACCESS_CAPABILITIES)
  capability!: RecordingAccessCapabilityDto;
}

// --- response shapes ---------------------------------------------------------

/** RecordingDto — the recording segment (the single projection point is recording.mappers.ts). */
export class RecordingDto {
  @ApiProperty({ type: String, format: 'uuid' })
  id!: string;

  @ApiProperty({ type: String, format: 'uuid' })
  meetingId!: string;

  @ApiProperty({ enum: RECORDING_STATUSES })
  status!: RecordingStatusDto;

  @ApiProperty({ type: String, description: 'claimed name of the authorizing host' })
  startedByDisplayName!: string;

  @ApiProperty({ type: String, format: 'date-time' })
  startedAt!: string;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  stoppedAt!: string | null;

  @ApiProperty({ enum: RECORDING_STOP_REASONS, nullable: true })
  stopReason!: RecordingStopReasonDto | null;

  @ApiProperty({ type: Number, description: '0-based segment index (FR-004)' })
  segmentSequence!: number;

  @ApiProperty({ type: Number, nullable: true })
  durationMs!: number | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'sha256 hex; null until FINALIZED (FR-015)',
  })
  contentHash!: string | null;

  @ApiProperty({ type: Number, nullable: true })
  sizeBytes!: number | null;

  @ApiProperty({ type: String, nullable: true })
  retentionPolicyApplied!: string | null;

  @ApiProperty({ type: Boolean })
  legalHold!: boolean;

  @ApiProperty({
    type: String,
    format: 'date-time',
    nullable: true,
    description: 'media-deletion time; null = media present',
  })
  deletedAt!: string | null;
}

/** RecordingStateDto — the room-level indicator truth (drives the indicator on join). */
export class RecordingStateDto {
  @ApiProperty({ type: Boolean, description: 'current state (FR-002/FR-003) — never silent' })
  recordingActive!: boolean;

  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  activeRecordingId!: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'niche-aware consent-notice i18n key (011 seam)',
  })
  consentNoticeKey!: string | null;
}

/** RecordingAccessUrlDto — the issued signed access URL (single-recording, time-limited). */
export class RecordingAccessUrlDto {
  @ApiProperty({
    type: String,
    description: 'GET /recordings/:id/media?token=... (single-recording capability URL)',
  })
  url!: string;

  @ApiProperty({ enum: RECORDING_ACCESS_CAPABILITIES })
  capability!: RecordingAccessCapabilityDto;

  @ApiProperty({ type: String, format: 'date-time', description: 'URL expiry (FR-012)' })
  expiresAt!: string;
}

/** RecordingAccessEventDto — an access-log entry (issuance + use + denial). */
export class RecordingAccessEventDto {
  @ApiProperty({ type: String, format: 'uuid' })
  id!: string;

  @ApiProperty({ enum: RECORDING_ACCESS_EVENT_TYPES })
  eventType!: RecordingAccessEventTypeDto;

  @ApiProperty({ type: String, description: 'claimed name of the accessing identity' })
  actorDisplayName!: string;

  @ApiProperty({ type: String, nullable: true })
  actorRole!: string | null;

  @ApiProperty({ enum: RECORDING_ACCESS_CAPABILITIES, nullable: true })
  capability!: RecordingAccessCapabilityDto | null;

  @ApiProperty({ type: String, nullable: true, description: 'denial reason for ACCESS_DENIED' })
  reason!: string | null;

  @ApiProperty({ type: String, format: 'date-time' })
  at!: string;
}

/** RecordingCustodyEventDto — a lifecycle/chain-of-custody entry (for the access-log view). */
export class RecordingCustodyEventDto {
  @ApiProperty({ type: String, format: 'uuid' })
  id!: string;

  @ApiProperty({ type: String, description: 'RecordingLifecycleEventType' })
  eventType!: string;

  @ApiProperty({ type: String, nullable: true, description: "'system' for SYSTEM" })
  actorDisplayName!: string | null;

  @ApiProperty({ type: String, nullable: true, description: 'on FINALIZED' })
  contentHash!: string | null;

  @ApiProperty({ type: String, nullable: true })
  reason!: string | null;

  @ApiProperty({ type: String, format: 'date-time' })
  at!: string;
}

/** RecordingLibraryItemDto — an admin library item (lifecycle facts + status). */
export class RecordingLibraryItemDto {
  @ApiProperty({ type: String, format: 'uuid' })
  id!: string;

  @ApiProperty({ type: String, format: 'uuid' })
  meetingId!: string;

  @ApiProperty({ type: String, format: 'uuid' })
  mediaSessionId!: string;

  @ApiProperty({ enum: RECORDING_STATUSES })
  status!: RecordingStatusDto;

  @ApiProperty({ type: String })
  startedByDisplayName!: string;

  @ApiProperty({ type: String, nullable: true, description: "null/'system' for an automatic stop" })
  stoppedByDisplayName!: string | null;

  @ApiProperty({ type: String, format: 'date-time' })
  startedAt!: string;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  stoppedAt!: string | null;

  @ApiProperty({ type: String, nullable: true })
  stopReason!: string | null;

  @ApiProperty({ type: Number })
  segmentSequence!: number;

  @ApiProperty({ type: Number, nullable: true })
  durationMs!: number | null;

  @ApiProperty({ type: String, nullable: true, description: 'survives media deletion (FR-022)' })
  contentHash!: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  integrityVerifiedAt!: string | null;

  @ApiProperty({ type: Boolean })
  integrityMismatch!: boolean;

  @ApiProperty({ type: String, nullable: true })
  retentionPolicyApplied!: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  retentionDueAt!: string | null;

  @ApiProperty({ type: Boolean })
  legalHold!: boolean;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  deletedAt!: string | null;
}

/** The paginated admin recording-library response. */
export class RecordingLibraryPageDto {
  @ApiProperty({ type: [RecordingLibraryItemDto] })
  items!: RecordingLibraryItemDto[];

  @ApiProperty({ type: String, nullable: true })
  nextCursor!: string | null;
}

/** The per-recording access-log response (access events + custody trail). */
export class RecordingAccessLogDto {
  @ApiProperty({ type: RecordingLibraryItemDto })
  recording!: RecordingLibraryItemDto;

  @ApiProperty({ type: [RecordingAccessEventDto] })
  access!: RecordingAccessEventDto[];

  @ApiProperty({ type: [RecordingCustodyEventDto] })
  custody!: RecordingCustodyEventDto[];
}

/** The integrity-verify response. */
export class RecordingVerifyDto {
  @ApiProperty({ type: Boolean })
  integrityOk!: boolean;

  @ApiProperty({ type: String, format: 'date-time' })
  verifiedAt!: string;
}
