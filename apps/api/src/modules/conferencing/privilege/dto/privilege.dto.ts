import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';

/**
 * Feature 030 — privilege/seal DTOs (US1/US2/US3). The public host control surfaces are
 * `@Public()`, the session token verified in-handler via RecordingService.resolvePrincipal
 * (the 004/008 pattern); never `@OrgScoped`. The admin manifest/log reads are `@OrgScoped`
 * + `@RequirePermission('recording:read')` (no new permission — host-token authority on the
 * public surface, recording:read for the admin reads). Every property carries an explicit
 * `@ApiProperty({ type })` (repo gotcha — tsx/esbuild emit no decorator metadata). No DTO
 * ever projects content, a name, or the privilege label free text beyond an i18n key.
 */

// --- wire enums --------------------------------------------------------------

export const SEALED_SESSION_STATUSES = ['SEALED', 'UNSEALED'] as const;
export type SealedSessionStatusDto = (typeof SEALED_SESSION_STATUSES)[number];

// --- request shapes (class-validator) ----------------------------------------

/** POST /session/:meetingId/privilege/mark/start — host-only. */
export class MarkPrivilegeStartDto {
  @ApiProperty({ type: String, description: 'the 002 meeting_host session token (in-body)' })
  @IsString()
  @IsNotEmpty()
  sessionToken!: string;

  @ApiProperty({
    type: String,
    required: false,
    description: 'an i18n KEY for the privilege label (never PII / free text)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  label?: string;

  @ApiProperty({
    type: String,
    required: false,
    description: 'a short PII-free reason code (never content / names)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  reason?: string;
}

/** POST /session/:meetingId/privilege/mark/stop — host-only. */
export class MarkPrivilegeStopDto {
  @ApiProperty({ type: String, description: 'the 002 meeting_host session token (in-body)' })
  @IsString()
  @IsNotEmpty()
  sessionToken!: string;
}

/** POST /session/:meetingId/seal | /unseal — host-only. */
export class SealSessionDto {
  @ApiProperty({ type: String, description: 'the 002 meeting_host session token (in-body)' })
  @IsString()
  @IsNotEmpty()
  sessionToken!: string;

  @ApiProperty({
    type: String,
    required: false,
    description: 'a short PII-free reason code (never content / names)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  reason?: string;
}

// --- response shapes ---------------------------------------------------------

/** PrivilegeIntervalDto — a marked privilege span (PII-free: label is an i18n key). */
export class PrivilegeIntervalDto {
  @ApiProperty({ type: String, format: 'uuid' })
  id!: string;

  @ApiProperty({ type: String, format: 'uuid' })
  meetingId!: string;

  @ApiProperty({
    type: String,
    format: 'uuid',
    nullable: true,
    description: 'the ACTIVE recording at open time (or null)',
  })
  recordingId!: string | null;

  @ApiProperty({ type: String, nullable: true, description: 'i18n key — never free text' })
  label!: string | null;

  @ApiProperty({ type: String, nullable: true, description: 'short PII-free reason code' })
  reason!: string | null;

  @ApiProperty({ type: String, format: 'date-time' })
  startedAt!: string;

  @ApiProperty({
    type: String,
    format: 'date-time',
    nullable: true,
    description: 'null = OPEN (fail-closed)',
  })
  endedAt!: string | null;
}

/** PrivilegeStateDto — the room-level privilege/seal indicator truth. */
export class PrivilegeStateDto {
  @ApiProperty({ type: Boolean, description: 'an interval is currently OPEN (never silent)' })
  privilegeOpen!: boolean;

  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  activeIntervalId!: string | null;

  @ApiProperty({ type: Boolean, description: 'the session is sealed (evidence disclosure gated)' })
  sealed!: boolean;
}

/** SealedSessionDto — the sealed/in-camera construct state. */
export class SealedSessionDto {
  @ApiProperty({ type: String, format: 'uuid' })
  id!: string;

  @ApiProperty({ type: String, format: 'uuid' })
  meetingId!: string;

  @ApiProperty({ enum: SEALED_SESSION_STATUSES })
  status!: SealedSessionStatusDto;

  @ApiProperty({ type: String, format: 'date-time' })
  sealedAt!: string;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  unsealedAt!: string | null;
}

/** A served-manifest discoverable segment (privileged spans subtracted). */
export class ManifestSegmentDto {
  @ApiProperty({ type: String, format: 'date-time' })
  startedAt!: string;

  @ApiProperty({ type: String, format: 'date-time' })
  endedAt!: string;
}

/** RecordingManifestDto — the served manifest (captured span MINUS privileged spans, US2). */
export class RecordingManifestDto {
  @ApiProperty({ type: String, format: 'uuid' })
  recordingId!: string;

  @ApiProperty({ type: String, format: 'date-time' })
  capturedStartedAt!: string;

  @ApiProperty({ type: String, format: 'date-time' })
  capturedEndedAt!: string;

  @ApiProperty({
    type: [ManifestSegmentDto],
    description: 'the DISCOVERABLE segments — privileged spans are NEVER present (US2)',
  })
  segments!: ManifestSegmentDto[];

  @ApiProperty({
    type: Boolean,
    description: 'at least one privileged span overlapped the captured span',
  })
  hasPrivilegedExclusion!: boolean;
}
