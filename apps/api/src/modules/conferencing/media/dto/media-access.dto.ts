import { ApiProperty } from '@nestjs/swagger';
import { IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

/**
 * T026 — public media-access DTOs (contracts/media-access.md). The session token
 * is verified in-handler via TokenService (R6); `@Public()`, never `@OrgScoped`.
 * Every property carries an explicit `@ApiProperty({ type })` (repo gotcha —
 * tsx/esbuild emit no decorator metadata).
 */

/** The 5 host-authoritative room modes — mirrored from the Prisma enum. */
export const MEDIA_ROOM_MODES = [
  'CONSULTATION',
  'CLASS',
  'PRIVATE',
  'OBSERVATION',
  'LOW_BANDWIDTH',
] as const;

/** The 3 media participant roles — mirrored from the Prisma enum. */
export const MEDIA_PARTICIPANT_ROLES = ['HOST', 'PARTICIPANT', 'OBSERVER'] as const;

/** The 4 connection-lifecycle states — mirrored from the Prisma enum. */
export const MEDIA_CONNECTION_STATES = [
  'CONNECTING',
  'CONNECTED',
  'RECONNECTING',
  'DISCONNECTED',
] as const;

/** The coarse quality buckets surfaced on the roster (FR-013). */
export const MEDIA_QUALITY_LEVELS = ['GOOD', 'FAIR', 'POOR', 'UNKNOWN'] as const;

export type MediaRoomModeWire = (typeof MEDIA_ROOM_MODES)[number];
export type MediaParticipantRoleWire = (typeof MEDIA_PARTICIPANT_ROLES)[number];
export type MediaConnectionStateWire = (typeof MEDIA_CONNECTION_STATES)[number];
export type MediaQualityLevelWire = (typeof MEDIA_QUALITY_LEVELS)[number];

export class MediaTokenRequestDto {
  @ApiProperty({ type: String, description: 'guest_session or meeting_host JWT' })
  @IsString()
  @MinLength(1)
  sessionToken!: string;

  @ApiProperty({
    type: String,
    required: false,
    description: 'Optional human-readable device/client label for the roster',
  })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  deviceLabel?: string;
}

/** The role-scoped grant capabilities mirrored from the SFU token (US6-AS3). */
export class MediaCapabilitiesDto {
  @ApiProperty({ type: Boolean })
  canPublish!: boolean;

  @ApiProperty({ type: Boolean })
  canSubscribe!: boolean;

  @ApiProperty({ type: Boolean })
  canPublishData!: boolean;
}

export class MediaTokenResponseDto {
  @ApiProperty({
    type: String,
    description: 'The short-lived LiveKit access token (redacted from logs)',
  })
  mediaToken!: string;

  @ApiProperty({ type: String, description: 'The org-namespaced SFU room name' })
  roomName!: string;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'The in-region SFU URL; null in dev/test (media plane unavailable)',
  })
  serverUrl!: string | null;

  @ApiProperty({ enum: MEDIA_PARTICIPANT_ROLES })
  participantRole!: MediaParticipantRoleWire;

  @ApiProperty({ type: MediaCapabilitiesDto })
  capabilities!: MediaCapabilitiesDto;

  @ApiProperty({ type: String, format: 'date-time' })
  expiresAt!: string;

  @ApiProperty({ type: String, format: 'uuid' })
  mediaSessionId!: string;

  @ApiProperty({ enum: MEDIA_ROOM_MODES })
  mode!: MediaRoomModeWire;
}
