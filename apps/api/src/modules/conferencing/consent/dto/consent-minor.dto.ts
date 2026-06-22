import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsISO8601, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';

const AGE_BANDS = ['UNDER_13', 'AGE_13_17', 'ADULT', 'UNKNOWN'] as const;
type AgeBand = (typeof AGE_BANDS)[number];

const VERIFICATION_STATUSES = ['PENDING', 'VERIFIED', 'REJECTED'] as const;
type VerificationStatus = (typeof VERIFICATION_STATUSES)[number];

/**
 * Feature 023 — declare a consent subject's age band (FR-001/FR-002). The band is the
 * enforcement input; the optional DOB is minimized evidence (never the enforcement input,
 * never audited). An idempotent upsert per (org, subjectKey).
 */
export class DeclareSubjectAgeDto {
  @ApiProperty({ type: 'string', enum: ['ACCOUNT', 'GUEST'] })
  @IsIn(['ACCOUNT', 'GUEST'])
  subjectType!: 'ACCOUNT' | 'GUEST';

  @ApiPropertyOptional({
    type: 'string',
    format: 'uuid',
    description: 'Set when subjectType=ACCOUNT',
  })
  @IsOptional()
  @IsUUID()
  subjectAccountId?: string;

  @ApiPropertyOptional({
    type: 'string',
    format: 'uuid',
    description: 'Set when subjectType=GUEST',
  })
  @IsOptional()
  @IsUUID()
  subjectGuestId?: string;

  @ApiProperty({
    type: 'string',
    enum: AGE_BANDS,
    description: 'UNDER_13 | AGE_13_17 are minor bands (the under-18 enforcement input)',
  })
  @IsIn(AGE_BANDS)
  ageBand!: AgeBand;

  @ApiPropertyOptional({
    type: 'string',
    format: 'date-time',
    description: 'OPTIONAL minimized evidence — never the enforcement input, never audited',
  })
  @IsOptional()
  @IsISO8601()
  dateOfBirth?: string;

  @ApiPropertyOptional({ type: 'string', description: 'Falls back to x-correlation-id' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  correlationId?: string;
}

/**
 * Feature 023 — start a guardian-consent ceremony (FR-004), version-pinned to the policy's
 * currently-effective version. The guardian is the acting party (distinct from the minor).
 */
export class StartGuardianVerificationDto {
  @ApiProperty({ type: 'string', enum: ['ACCOUNT', 'GUEST'], description: 'The MINOR subject' })
  @IsIn(['ACCOUNT', 'GUEST'])
  subjectType!: 'ACCOUNT' | 'GUEST';

  @ApiPropertyOptional({
    type: 'string',
    format: 'uuid',
    description: 'Set when subjectType=ACCOUNT',
  })
  @IsOptional()
  @IsUUID()
  subjectAccountId?: string;

  @ApiPropertyOptional({
    type: 'string',
    format: 'uuid',
    description: 'Set when subjectType=GUEST',
  })
  @IsOptional()
  @IsUUID()
  subjectGuestId?: string;

  @ApiProperty({
    type: 'string',
    enum: ['ACCOUNT', 'GUEST', 'SYSTEM'],
    description: 'The guardian acting party (distinct from the subject)',
  })
  @IsIn(['ACCOUNT', 'GUEST', 'SYSTEM'])
  guardianActorType!: 'ACCOUNT' | 'GUEST' | 'SYSTEM';

  @ApiPropertyOptional({
    type: 'string',
    format: 'uuid',
    description: 'Set when guardianActorType=ACCOUNT',
  })
  @IsOptional()
  @IsUUID()
  guardianAccountId?: string;

  @ApiPropertyOptional({
    type: 'string',
    format: 'uuid',
    description: 'Set when guardianActorType=GUEST',
  })
  @IsOptional()
  @IsUUID()
  guardianGuestId?: string;

  @ApiPropertyOptional({
    type: 'string',
    description: 'PII-free relationship label (e.g. PARENT | GUARDIAN)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  guardianRelationship?: string;

  @ApiPropertyOptional({ type: 'string', description: 'PII-free verification method/step label' })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  method?: string;

  @ApiPropertyOptional({ type: 'string', description: 'Falls back to x-correlation-id' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  correlationId?: string;
}

/**
 * Feature 023 — complete a guardian ceremony (FR-004): transition PENDING → VERIFIED|REJECTED.
 * Idempotent (re-verifying a VERIFIED row is a no-op; the DB state-guard refuses any revert).
 */
export class CompleteGuardianVerificationDto {
  @ApiProperty({
    type: 'string',
    enum: ['VERIFIED', 'REJECTED'],
    description: 'The terminal verification outcome',
  })
  @IsIn(['VERIFIED', 'REJECTED'])
  status!: 'VERIFIED' | 'REJECTED';

  @ApiPropertyOptional({ type: 'string', description: 'PII-free verification method/step label' })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  method?: string;

  @ApiPropertyOptional({ type: 'string', description: 'Falls back to x-correlation-id' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  correlationId?: string;
}

/** The declared age-profile result (no DOB surfaced — minimized). */
export class SubjectAgeProfileDto {
  @ApiProperty({ type: 'string', format: 'uuid' })
  id!: string;

  @ApiProperty({ type: 'string' })
  subjectKey!: string;

  @ApiProperty({ type: 'string', enum: AGE_BANDS })
  ageBand!: AgeBand;

  @ApiProperty({ type: 'boolean' })
  isMinor!: boolean;

  @ApiProperty({ type: 'string', format: 'date-time' })
  updatedAt!: string;
}

/** The guardian-ceremony result (PII-free). */
export class GuardianVerificationDto {
  @ApiProperty({ type: 'string', format: 'uuid' })
  id!: string;

  @ApiProperty({ type: 'string' })
  subjectKey!: string;

  @ApiProperty({ type: 'string', format: 'uuid' })
  policyId!: string;

  @ApiProperty({ type: 'string', format: 'uuid' })
  policyVersionId!: string;

  @ApiProperty({ type: 'integer' })
  version!: number;

  @ApiProperty({ type: 'string', enum: VERIFICATION_STATUSES })
  status!: VerificationStatus;

  @ApiProperty({ type: 'string', nullable: true })
  guardianRelationship!: string | null;

  @ApiProperty({ type: 'string', nullable: true })
  method!: string | null;

  @ApiProperty({ type: 'string', format: 'date-time', nullable: true })
  verifiedAt!: string | null;

  @ApiProperty({ type: 'string', format: 'date-time' })
  createdAt!: string;
}

// Re-export the literal-union types for the service (single source of truth).
export type { AgeBand, VerificationStatus };
