import { ApiProperty } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString, MaxLength, MinLength, ValidateIf } from 'class-validator';

/**
 * T021/T034/T042/T047 — public screen-share DTOs (contracts/screen-share-*.md).
 * The session token is verified in-handler via TokenService (R6); `@Public()`,
 * never `@OrgScoped`. Every property carries an explicit `@ApiProperty({ type })`
 * (repo gotcha — tsx/esbuild emit no decorator metadata). Wire enums mirror the
 * Prisma enums.
 */

/** The source a presenter chose at share start (mirrors ScreenShareContentType). */
export const SHARE_CONTENT_TYPES = ['SCREEN', 'WINDOW', 'TAB'] as const;
export type ShareContentType = (typeof SHARE_CONTENT_TYPES)[number];

/** Who may share in a room (mirrors ScreenSharePermissionMode). */
export const SHARE_PERMISSION_MODES = ['HOST_ONLY', 'EXPLICIT_GRANT', 'ALL_PARTICIPANTS'] as const;
export type SharePermissionMode = (typeof SHARE_PERMISSION_MODES)[number];

/** The request-flow state (mirrors the string requestState on ScreenShareEvent). */
export const SHARE_REQUEST_STATES = ['PENDING', 'GRANTED', 'DENIED', 'CANCELLED'] as const;
export type ShareRequestState = (typeof SHARE_REQUEST_STATES)[number];

// --- US1: share-state read + start/stop --------------------------------------

/** The active-share nested shape on the share-state read (null = none). */
export class ActiveShareDto {
  @ApiProperty({ type: String, format: 'uuid' })
  shareEventId!: string;

  @ApiProperty({ type: String, format: 'uuid' })
  presenterParticipantId!: string;

  @ApiProperty({ type: String })
  presenterDisplayName!: string;

  @ApiProperty({ enum: SHARE_CONTENT_TYPES })
  contentType!: ShareContentType;

  @ApiProperty({ type: String, format: 'date-time' })
  startedAt!: string;
}

/** A pending request entry (HOST-only on the wire; empty for non-hosts). */
export class PendingShareRequestDto {
  @ApiProperty({ type: String, format: 'uuid' })
  shareEventId!: string;

  @ApiProperty({ type: String, format: 'uuid' })
  requesterParticipantId!: string;

  @ApiProperty({ type: String })
  requesterDisplayName!: string;

  @ApiProperty({ type: String, format: 'date-time' })
  requestedAt!: string;
}

export class ShareStateDto {
  @ApiProperty({ type: String, format: 'uuid' })
  meetingId!: string;

  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  mediaSessionId!: string | null;

  @ApiProperty({ enum: SHARE_PERMISSION_MODES })
  permissionMode!: SharePermissionMode;

  @ApiProperty({ type: Number })
  maxConcurrentShares!: number;

  @ApiProperty({ type: Boolean, description: 'Does the CALLER have permission to start now?' })
  canShare!: boolean;

  @ApiProperty({ type: ActiveShareDto, nullable: true })
  activeShare!: ActiveShareDto | null;

  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  spotlightParticipantId!: string | null;

  @ApiProperty({ type: Boolean, description: '008 seam; false here' })
  recordingActive!: boolean;

  @ApiProperty({ type: [PendingShareRequestDto], description: 'HOST-only; empty for non-host' })
  pendingRequests!: PendingShareRequestDto[];
}

export class StartShareDto {
  @ApiProperty({ type: String, description: 'guest_session or meeting_host JWT' })
  @IsString()
  @MinLength(1)
  sessionToken!: string;

  @ApiProperty({
    enum: SHARE_CONTENT_TYPES,
    description: 'chosen source kind (from getDisplayMedia)',
  })
  @IsIn(SHARE_CONTENT_TYPES)
  contentType!: ShareContentType;
}

export class StartShareResponseDto {
  @ApiProperty({ type: String, format: 'uuid' })
  shareEventId!: string;

  @ApiProperty({ type: String, format: 'uuid' })
  presenterParticipantId!: string;

  @ApiProperty({ enum: SHARE_CONTENT_TYPES })
  contentType!: ShareContentType;

  @ApiProperty({ type: String, format: 'date-time' })
  startedAt!: string;

  @ApiProperty({
    type: String,
    description: 'augmented credential WITH screen-share publish (redacted in logs)',
  })
  mediaToken!: string;

  @ApiProperty({ type: String, nullable: true, description: 'in-region SFU URL; null in dev/test' })
  serverUrl!: string | null;

  @ApiProperty({
    type: String,
    format: 'uuid',
    nullable: true,
    description: 'set when this start took over a prior share',
  })
  replacedShareEventId!: string | null;
}

export class StopShareDto {
  @ApiProperty({ type: String, description: 'presenter (own) OR host (any)' })
  @IsString()
  @MinLength(1)
  sessionToken!: string;

  @ApiProperty({
    type: String,
    format: 'uuid',
    required: false,
    description: 'host targets a specific active share; omitted = caller own / single active',
  })
  @IsOptional()
  @IsString()
  shareEventId?: string;
}

// --- US2: host permission control --------------------------------------------

export class SetSharePolicyDto {
  @ApiProperty({ type: String })
  @IsString()
  @MinLength(1)
  sessionToken!: string;

  @ApiProperty({ enum: SHARE_PERMISSION_MODES })
  @IsIn(SHARE_PERMISSION_MODES)
  permissionMode!: SharePermissionMode;
}

export class SharePolicyDto {
  @ApiProperty({ type: String, format: 'uuid' })
  meetingId!: string;

  @ApiProperty({ enum: SHARE_PERMISSION_MODES })
  permissionMode!: SharePermissionMode;

  @ApiProperty({ enum: SHARE_PERMISSION_MODES })
  previousPermissionMode!: SharePermissionMode;

  @ApiProperty({ type: String, description: 'host:<accountId>' })
  changedByActor!: string;

  @ApiProperty({ type: String, format: 'date-time' })
  changedAt!: string;

  @ApiProperty({ type: String })
  correlationId!: string;
}

export class GrantSharePermissionDto {
  @ApiProperty({ type: String })
  @IsString()
  @MinLength(1)
  sessionToken!: string;

  @ApiProperty({ type: String, format: 'uuid', description: 'the participant to authorize' })
  @IsString()
  @MinLength(1)
  participantId!: string;
}

export class RevokeSharePermissionDto {
  @ApiProperty({ type: String })
  @IsString()
  @MinLength(1)
  sessionToken!: string;

  @ApiProperty({ type: String, format: 'uuid' })
  @IsString()
  @MinLength(1)
  participantId!: string;
}

export class SharePermissionGrantDto {
  @ApiProperty({ type: String, format: 'uuid' })
  meetingId!: string;

  @ApiProperty({ type: String, format: 'uuid' })
  participantId!: string;

  @ApiProperty({ type: String })
  resolvedIdentityKey!: string;

  @ApiProperty({ type: String, description: 'host:<accountId>' })
  grantedByActor!: string;

  @ApiProperty({ type: String, format: 'date-time' })
  grantedAt!: string;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  revokedAt!: string | null;

  @ApiProperty({ type: String })
  correlationId!: string;
}

// --- US3: request-to-share ---------------------------------------------------

export class RequestShareDto {
  @ApiProperty({ type: String })
  @IsString()
  @MinLength(1)
  sessionToken!: string;
}

export class DecideShareRequestDto {
  @ApiProperty({ type: String })
  @IsString()
  @MinLength(1)
  sessionToken!: string;

  @ApiProperty({ enum: ['GRANT', 'DENY'] })
  @IsIn(['GRANT', 'DENY'])
  decision!: 'GRANT' | 'DENY';
}

export class CancelShareRequestDto {
  @ApiProperty({ type: String })
  @IsString()
  @MinLength(1)
  sessionToken!: string;
}

export class ShareRequestDto {
  @ApiProperty({ type: String, format: 'uuid' })
  shareEventId!: string;

  @ApiProperty({ type: String, format: 'uuid' })
  requesterParticipantId!: string;

  @ApiProperty({ enum: SHARE_REQUEST_STATES })
  requestState!: ShareRequestState;

  @ApiProperty({ type: String, format: 'date-time' })
  requestedAt!: string;

  @ApiProperty({ type: String, required: false, description: 'host:<accountId> who decided' })
  decidedByActor?: string;

  @ApiProperty({ type: String, format: 'date-time', required: false })
  decidedAt?: string;
}

// --- US4: spotlight ----------------------------------------------------------

export class SetSpotlightDto {
  @ApiProperty({ type: String })
  @IsString()
  @MinLength(1)
  sessionToken!: string;

  @ApiProperty({
    type: String,
    format: 'uuid',
    nullable: true,
    description: 'participant to spotlight; null = clear',
  })
  @ValidateIf((_o, v) => v !== null)
  @IsString()
  @MaxLength(64)
  spotlightParticipantId!: string | null;
}

export class SpotlightDto {
  @ApiProperty({ type: String, format: 'uuid' })
  meetingId!: string;

  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  spotlightParticipantId!: string | null;

  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  previousParticipantId!: string | null;

  @ApiProperty({ type: String, description: 'host:<accountId>' })
  changedByActor!: string;

  @ApiProperty({ type: String, format: 'date-time' })
  changedAt!: string;

  @ApiProperty({ type: String })
  correlationId!: string;
}
