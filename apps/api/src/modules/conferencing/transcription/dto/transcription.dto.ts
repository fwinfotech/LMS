import { ApiProperty } from '@nestjs/swagger';
import { IsIn, IsNotEmpty, IsOptional, IsString } from 'class-validator';

/**
 * Feature 033 — AI-transcription DTOs (US1–US5). The @Public host session surface
 * (start/stop/summary/state) carries the 002 meeting_host session token in-handler via
 * TokenService (the 004/008 pattern); never @OrgScoped. The admin transcript/summary reads are
 * @OrgScoped + @RequirePermission('consent:read') (admin transcript read REUSES consent:read —
 * no new RBAC permission). Every property carries an explicit @ApiProperty({ type }) (repo
 * gotcha — tsx/esbuild emit no decorator metadata). No DTO ever projects a token, storage
 * credential, or the transcript/summary TEXT (FR-008) — reads return facts + a decrypt payload
 * only on the explicit admin content endpoints.
 */

// --- wire enums --------------------------------------------------------------

export const AI_TRANSCRIPTION_STATUSES = [
  'PENDING',
  'ACTIVE',
  'FINALIZED',
  'FAILED',
  'BLOCKED_NO_CONSENT',
  'DELETED_BY_RETENTION',
] as const;
export type AiTranscriptionStatusDto = (typeof AI_TRANSCRIPTION_STATUSES)[number];

export const AI_SUMMARY_TYPES = ['GENERIC', 'SOAP_NOTE'] as const;
export type AiSummaryTypeDto = (typeof AI_SUMMARY_TYPES)[number];

export const AI_SUMMARY_STATUSES = [
  'PENDING',
  'FINALIZED',
  'FAILED',
  'BLOCKED_NO_CONSENT',
] as const;
export type AiSummaryStatusDto = (typeof AI_SUMMARY_STATUSES)[number];

// --- request shapes (class-validator) ----------------------------------------

/** POST /session/:meetingId/transcription/start — host-only, AI-consent-gated. */
export class StartTranscriptionDto {
  @ApiProperty({ type: String, description: 'the 002 meeting_host session token (in-body)' })
  @IsString()
  @IsNotEmpty()
  sessionToken!: string;
}

/** POST /session/:meetingId/transcription/stop — host-only. Finalizes + encrypts the transcript. */
export class StopTranscriptionDto {
  @ApiProperty({ type: String, description: 'the 002 meeting_host session token (in-body)' })
  @IsString()
  @IsNotEmpty()
  sessionToken!: string;
}

/** POST /session/:meetingId/transcription/summary — host-only. Re-checks AI consent first. */
export class GenerateSummaryDto {
  @ApiProperty({ type: String, description: 'the 002 meeting_host session token (in-body)' })
  @IsString()
  @IsNotEmpty()
  sessionToken!: string;

  @ApiProperty({
    type: String,
    required: false,
    enum: AI_SUMMARY_TYPES,
    description:
      'optional override; defaults to SOAP_NOTE for a THERAPY meeting, GENERIC otherwise',
  })
  @IsOptional()
  @IsString()
  @IsIn(AI_SUMMARY_TYPES)
  summaryType?: AiSummaryTypeDto;
}

// --- response shapes ---------------------------------------------------------

/** The @Public state read — facts only, NEVER the transcript text. */
export class TranscriptionStateDto {
  @ApiProperty({ type: String, format: 'uuid' })
  transcriptionSessionId!: string;

  @ApiProperty({ type: String, enum: AI_TRANSCRIPTION_STATUSES })
  status!: AiTranscriptionStatusDto;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'the AI-consent-notice i18n key to surface',
  })
  consentNoticeKey!: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description: "the gate outcome at start ('ALLOWED'|'BLOCKED')",
  })
  consentGateOutcome!: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'sha256 of the plaintext transcript (null until FINALIZED)',
  })
  contentHash!: string | null;
}

/** The host stop result — facts only. */
export class TranscriptionStopResultDto {
  @ApiProperty({ type: String, format: 'uuid' })
  transcriptionSessionId!: string;

  @ApiProperty({ type: String, enum: AI_TRANSCRIPTION_STATUSES })
  status!: AiTranscriptionStatusDto;

  @ApiProperty({ type: String, nullable: true })
  contentHash!: string | null;
}

/** The host summary-generation result — facts only. */
export class SummaryResultDto {
  @ApiProperty({ type: String, format: 'uuid' })
  summaryId!: string;

  @ApiProperty({ type: String, enum: AI_SUMMARY_TYPES })
  summaryType!: AiSummaryTypeDto;

  @ApiProperty({ type: String, enum: AI_SUMMARY_STATUSES })
  status!: AiSummaryStatusDto;

  @ApiProperty({ type: String, nullable: true })
  contentHash!: string | null;
}

/** One row in the admin transcription library — facts only, NEVER the transcript text. */
export class TranscriptionSummaryRowDto {
  @ApiProperty({ type: String, format: 'uuid' })
  id!: string;

  @ApiProperty({ type: String, format: 'uuid' })
  meetingId!: string;

  @ApiProperty({ type: String, enum: AI_TRANSCRIPTION_STATUSES })
  status!: AiTranscriptionStatusDto;

  @ApiProperty({ type: String, nullable: true })
  consentGateOutcome!: string | null;

  @ApiProperty({ type: String, nullable: true })
  contentHash!: string | null;

  @ApiProperty({ type: Boolean })
  legalHold!: boolean;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: string;
}

/** The admin transcription library page. */
export class TranscriptionLibraryPageDto {
  @ApiProperty({ type: [TranscriptionSummaryRowDto] })
  items!: TranscriptionSummaryRowDto[];
}

/**
 * The admin transcript/summary CONTENT read — this is the ONLY DTO that projects the decrypted
 * text (the explicit, default-deny + audited content endpoint, FR-005). The text is NEVER on a
 * list/state DTO and NEVER in an audit payload.
 */
export class TranscriptionContentDto {
  @ApiProperty({ type: String, format: 'uuid' })
  transcriptionSessionId!: string;

  @ApiProperty({ type: String, description: 'the decrypted transcript/summary text' })
  content!: string;

  @ApiProperty({ type: String, description: 'sha256 of the plaintext (the integrity proof)' })
  contentHash!: string;
}
