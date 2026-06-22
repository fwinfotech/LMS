import { ApiProperty } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

/**
 * Feature 027 — in-meeting moderation DTOs (spec FR-001..FR-007). The @Public
 * participant/host surfaces verify the 002 `guest_session`/`meeting_host` session
 * token in-handler via TokenService (R6); the staff abuse-review surface is
 * @OrgScoped + @RequirePermission('session:moderate'). Every property carries an
 * explicit `@ApiProperty({ type })` (repo gotcha — tsx/esbuild emit no decorator
 * metadata). Wire enums mirror the Prisma enums.
 */

/** The abuse-report categories (mirror AbuseReportCategory). */
export const ABUSE_CATEGORIES = [
  'HARASSMENT',
  'HATE_SPEECH',
  'SEXUAL_CONTENT',
  'SELF_HARM',
  'SPAM',
  'OTHER',
] as const;
export type AbuseCategory = (typeof ABUSE_CATEGORIES)[number];

/** The abuse-report review states (mirror AbuseReportState). */
export const ABUSE_REPORT_STATES = ['OPEN', 'REVIEWING', 'RESOLVED', 'DISMISSED'] as const;
export type AbuseReportStateWire = (typeof ABUSE_REPORT_STATES)[number];

/** The hand-raise lifecycle states (mirror HandRaiseState). */
export const HAND_RAISE_STATES = ['RAISED', 'ACKNOWLEDGED', 'LOWERED', 'DISMISSED'] as const;
export type HandRaiseStateWire = (typeof HAND_RAISE_STATES)[number];

// --- US1: force-mute / unmute / eject -----------------------------------------

export class ForceMuteDto {
  @ApiProperty({ type: String, description: 'host/assistant guest_session or meeting_host JWT' })
  @IsString()
  @MinLength(1)
  sessionToken!: string;

  @ApiProperty({ type: String, format: 'uuid', description: 'the participant to force-mute' })
  @IsString()
  @MinLength(1)
  participantId!: string;
}

export class EjectParticipantDto {
  @ApiProperty({ type: String, description: 'host/assistant guest_session or meeting_host JWT' })
  @IsString()
  @MinLength(1)
  sessionToken!: string;

  @ApiProperty({ type: String, format: 'uuid', description: 'the participant to eject' })
  @IsString()
  @MinLength(1)
  participantId!: string;
}

/** The committed moderation result on a force-mute / unmute / eject. */
export class ModerationActionResultDto {
  @ApiProperty({ type: String, format: 'uuid' })
  participantId!: string;

  @ApiProperty({ type: String, description: 'the connection state after the action' })
  connectionState!: string;

  @ApiProperty({ type: Boolean })
  micMuted!: boolean;

  @ApiProperty({ type: Boolean, description: 'true while a host force-mute is in effect' })
  forceMuted!: boolean;

  @ApiProperty({ type: Boolean, description: 'true once ejected' })
  ejected!: boolean;
}

// --- US2: hand-raise queue ----------------------------------------------------

export class RaiseHandDto {
  @ApiProperty({ type: String, description: 'guest_session or meeting_host JWT' })
  @IsString()
  @MinLength(1)
  sessionToken!: string;
}

export class LowerHandDto {
  @ApiProperty({ type: String, description: 'the raiser lowers their own hand' })
  @IsString()
  @MinLength(1)
  sessionToken!: string;
}

export class DecideHandRaiseDto {
  @ApiProperty({ type: String, description: 'host/assistant token' })
  @IsString()
  @MinLength(1)
  sessionToken!: string;

  @ApiProperty({ enum: ['ACKNOWLEDGE', 'DISMISS'] })
  @IsIn(['ACKNOWLEDGE', 'DISMISS'])
  decision!: 'ACKNOWLEDGE' | 'DISMISS';
}

export class HandRaiseDto {
  @ApiProperty({ type: String, format: 'uuid' })
  handRaiseId!: string;

  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  raiserParticipantId!: string | null;

  @ApiProperty({ enum: HAND_RAISE_STATES })
  state!: HandRaiseStateWire;

  @ApiProperty({ type: String, format: 'date-time' })
  raisedAt!: string;

  @ApiProperty({ type: String, description: 'host:<accountId> who decided', required: false })
  decidedByActor?: string;

  @ApiProperty({ type: String, format: 'date-time', required: false })
  decidedAt?: string;
}

/** The host's FIFO hand-raise queue (RAISED first, oldest-first). */
export class HandRaiseQueueDto {
  @ApiProperty({ type: String, format: 'uuid' })
  meetingId!: string;

  @ApiProperty({ type: [HandRaiseDto], description: 'the live RAISED queue, FIFO (oldest first)' })
  queue!: HandRaiseDto[];
}

// --- US3: abuse reporting -----------------------------------------------------

export class FileAbuseReportDto {
  @ApiProperty({ type: String, description: 'the reporting participant token' })
  @IsString()
  @MinLength(1)
  sessionToken!: string;

  @ApiProperty({ enum: ABUSE_CATEGORIES, description: 'the abuse category (required)' })
  @IsIn(ABUSE_CATEGORIES)
  category!: AbuseCategory;

  @ApiProperty({
    type: String,
    format: 'uuid',
    required: false,
    description: 'the reported participant (omit for a general meeting report)',
  })
  @IsOptional()
  @IsString()
  reportedParticipantId?: string;

  @ApiProperty({
    type: String,
    required: false,
    description: 'optional free-text note (PII — never audited)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  note?: string;
}

/** The participant-facing receipt (NEVER echoes the note back into any log). */
export class AbuseReportReceiptDto {
  @ApiProperty({ type: String, format: 'uuid' })
  reportId!: string;

  @ApiProperty({ enum: ABUSE_CATEGORIES })
  category!: AbuseCategory;

  @ApiProperty({ enum: ABUSE_REPORT_STATES })
  reportState!: AbuseReportStateWire;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: string;
}

/** A staff-facing report row (list/get). Includes the note for the reviewer only. */
export class AbuseReportItemDto {
  @ApiProperty({ type: String, format: 'uuid' })
  reportId!: string;

  @ApiProperty({ type: String, format: 'uuid' })
  meetingId!: string;

  @ApiProperty({ enum: ABUSE_CATEGORIES })
  category!: AbuseCategory;

  @ApiProperty({ enum: ABUSE_REPORT_STATES })
  reportState!: AbuseReportStateWire;

  @ApiProperty({ type: String, nullable: true, description: 'the reporter identity key' })
  reporterResolvedIdentityKey!: string;

  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  reportedParticipantId!: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'free-text note shown to the reviewer (PII — never in audit)',
  })
  note!: string | null;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: string;
}

export class AbuseReportListDto {
  @ApiProperty({ type: [AbuseReportItemDto] })
  reports!: AbuseReportItemDto[];
}

export class ReviewAbuseReportDto {
  @ApiProperty({ enum: ['REVIEW', 'RESOLVE', 'DISMISS'], description: 'the review transition' })
  @IsIn(['REVIEW', 'RESOLVE', 'DISMISS'])
  decision!: 'REVIEW' | 'RESOLVE' | 'DISMISS';
}

export class AbuseReportListQueryDto {
  @ApiProperty({ type: String, format: 'uuid', required: false, description: 'filter by meeting' })
  @IsOptional()
  @IsString()
  meetingId?: string;
}
