import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString, IsUUID, MaxLength, MinLength } from 'class-validator';

/** Self-service withdrawal (the subject). Targets the logical policy, not a version. */
export class WithdrawConsentDto {
  @ApiProperty({ type: 'string', description: 'The 002 guest_session/meeting_host token' })
  @IsString()
  @MinLength(1)
  sessionToken!: string;

  @ApiProperty({
    type: 'string',
    format: 'uuid',
    description: 'The policy to withdraw standing consent for',
  })
  @IsUUID()
  policyId!: string;

  @ApiPropertyOptional({ type: 'string' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  correlationId?: string;
}

/** Admin-on-behalf withdrawal (Owner/Admin on a verified data-principal request). */
export class AdminWithdrawConsentDto {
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
    description: 'PII-free basis, e.g. VERIFIED_DATA_PRINCIPAL_REQUEST',
  })
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  onBehalfBasis!: string;

  @ApiPropertyOptional({
    type: 'string',
    nullable: true,
    description: 'Guardian/third-party relationship (V1/V2); null for an Admin-on-behalf',
  })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  relationship?: string;

  @ApiPropertyOptional({ type: 'string' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  correlationId?: string;
}

/** Record a data-principal erasure request (distinct from a withdrawal). */
export class ConsentErasureRequestDto {
  @ApiProperty({ type: 'string', enum: ['ACCOUNT', 'GUEST'] })
  @IsIn(['ACCOUNT', 'GUEST'])
  subjectType!: 'ACCOUNT' | 'GUEST';

  @ApiPropertyOptional({ type: 'string', format: 'uuid' })
  @IsOptional()
  @IsUUID()
  subjectAccountId?: string;

  @ApiPropertyOptional({ type: 'string', format: 'uuid' })
  @IsOptional()
  @IsUUID()
  subjectGuestId?: string;

  @ApiPropertyOptional({ type: 'string', description: 'Optional PII-free reason' })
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

/** The recorded + routed erasure-request result (the request is never itself erased). */
export class ErasureRequestResultDto {
  @ApiProperty({ type: 'string', format: 'uuid' })
  requestId!: string;

  @ApiProperty({ type: 'string' })
  subjectKey!: string;

  @ApiProperty({ type: 'string', enum: ['retention_erasure_seam'] })
  routedTo!: 'retention_erasure_seam';

  @ApiProperty({ type: 'string', format: 'date-time' })
  recordedAt!: string;
}
