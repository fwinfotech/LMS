import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, IsUUID, MaxLength, MinLength } from 'class-validator';

/** One required-consent notice item the subject must accept (the join prompt). */
export class RequiredConsentItemDto {
  @ApiProperty({ type: 'string', format: 'uuid' })
  policyId!: string;

  @ApiProperty({ type: 'string' })
  policyKey!: string;

  @ApiProperty({ type: 'string', enum: ['LEGAL', 'THERAPY', 'EDUCATION', 'FITNESS'] })
  vertical!: string;

  @ApiProperty({
    type: 'string',
    format: 'uuid',
    description: 'The currently-effective version id to accept',
  })
  requiredVersionId!: string;

  @ApiProperty({ type: 'integer', description: 'The currently-effective version number' })
  version!: number;

  @ApiProperty({ type: 'string', description: 'The niche-aware base body i18n key' })
  bodyI18nKey!: string;

  @ApiProperty({
    type: 'object',
    additionalProperties: { type: 'string' },
    nullable: true,
    description: 'Org-authored body overrides per locale (else render the i18n key)',
  })
  bodyByLocale!: Record<string, string> | null;

  @ApiProperty({ type: 'string' })
  acknowledgmentLabelI18nKey!: string;

  @ApiProperty({ type: 'string', enum: ['REQUIRED', 'ACCEPTED'] })
  standing!: 'REQUIRED' | 'ACCEPTED';
}

/** The meeting's required-consent determination for the calling subject (US1). */
export class RequiredConsentDto {
  @ApiProperty({ type: 'string', format: 'uuid' })
  meetingId!: string;

  @ApiProperty({ type: RequiredConsentItemDto, isArray: true })
  items!: RequiredConsentItemDto[];

  @ApiProperty({ type: 'boolean', description: "true ⇒ consent does not block this person's join" })
  allSatisfied!: boolean;
}

/** Accept a required notice (the subject acts for themselves). */
export class AcceptConsentDto {
  @ApiProperty({ type: 'string', description: 'The 002 guest_session/meeting_host token' })
  @IsString()
  @MinLength(1)
  sessionToken!: string;

  @ApiProperty({
    type: 'string',
    format: 'uuid',
    description: 'MUST be the currently-effective version (a stale id → 409)',
  })
  @IsUUID()
  policyVersionId!: string;

  // --- Feature 023 — acknowledgment provenance (additive, optional, captured onto the
  // immutable ConsentRecord; null-safe for legacy rows; the raw acknowledgmentText is NEVER
  // copied into an audit payload). ---
  @ApiPropertyOptional({
    type: 'string',
    description: 'The locale the notice was presented in (e.g. en | hi)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(35)
  presentedLocale?: string;

  @ApiPropertyOptional({
    type: 'string',
    description: 'The exact acknowledgment text the subject affirmed (evidence; never audited)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  acknowledgmentText?: string;

  @ApiPropertyOptional({
    type: 'string',
    description: 'How it was acknowledged (e.g. CHECKBOX | TYPED | CLICK)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(60)
  acknowledgmentMethod?: string;

  @ApiPropertyOptional({ type: 'string', description: 'Falls back to x-correlation-id' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  correlationId?: string;
}

/** Decline a required notice (held in lobby; recorded). */
export class DeclineConsentDto {
  @ApiProperty({ type: 'string' })
  @IsString()
  @MinLength(1)
  sessionToken!: string;

  @ApiProperty({ type: 'string', format: 'uuid' })
  @IsUUID()
  policyVersionId!: string;

  @ApiPropertyOptional({ type: 'string', description: 'Optional PII-free decline reason' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;

  @ApiPropertyOptional({ type: 'string' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  correlationId?: string;
}

/** The result of an accept/decline/withdraw decision (the current standing). */
export class ConsentDecisionResultDto {
  @ApiProperty({ type: 'string', format: 'uuid' })
  recordId!: string;

  @ApiProperty({ type: 'string', enum: ['ACCEPT', 'DECLINE', 'WITHDRAW'] })
  decision!: 'ACCEPT' | 'DECLINE' | 'WITHDRAW';

  @ApiProperty({ type: 'string', format: 'uuid' })
  policyId!: string;

  @ApiProperty({ type: 'integer' })
  version!: number;

  @ApiProperty({ type: 'string' })
  subjectKey!: string;

  @ApiProperty({ type: 'string', format: 'date-time' })
  createdAt!: string;

  @ApiProperty({ type: 'boolean', description: 'true ⇒ consent no longer blocks the join' })
  allSatisfied!: boolean;
}
