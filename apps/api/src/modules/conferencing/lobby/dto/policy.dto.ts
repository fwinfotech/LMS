import { ApiProperty } from '@nestjs/swagger';
import { ORG_ROLES } from '@repo/conferencing-domain';
import { IsBoolean, IsIn, IsOptional, IsString, MinLength, ValidateIf } from 'class-validator';

/**
 * T060 — auto-admit rule + pre-screening grant DTOs (policy.md). Explicit
 * `@ApiProperty`. A create rule requires at least one match condition (both
 * null → 400) — enforced by the `@ValidateIf` cross-field rule below.
 */
const ORG_ROLE_VALUES = [...ORG_ROLES];

export class CreateAutoAdmitRuleDto {
  @ApiProperty({ type: String, required: false, enum: ORG_ROLE_VALUES })
  @IsOptional()
  @IsIn(ORG_ROLE_VALUES)
  matchRole?: (typeof ORG_ROLES)[number];

  @ApiProperty({ type: String, required: false, enum: ['INVITED', 'UNKNOWN'] })
  @IsOptional()
  @IsIn(['INVITED', 'UNKNOWN'])
  matchInviteStatus?: 'INVITED' | 'UNKNOWN';

  @ApiProperty({ type: String, enum: ['ADMIT', 'HOLD'] })
  @IsIn(['ADMIT', 'HOLD'])
  outcome!: 'ADMIT' | 'HOLD';

  @ApiProperty({ type: Boolean, required: false, default: true })
  @IsOptional()
  @IsBoolean()
  enabled?: boolean;

  // At least one match condition must be present (both null → 400). When both
  // are absent this validator runs and always fails with a clear message.
  @ApiProperty({ type: String, required: false, readOnly: true })
  @ValidateIf(
    (o: CreateAutoAdmitRuleDto) => o.matchRole === undefined && o.matchInviteStatus === undefined,
  )
  @IsString({ message: 'at least one of matchRole or matchInviteStatus is required' })
  @MinLength(1, { message: 'at least one of matchRole or matchInviteStatus is required' })
  readonly _atLeastOneMatch?: never;
}

export class UpdateAutoAdmitRuleDto {
  @ApiProperty({ type: String, required: false, enum: ORG_ROLE_VALUES, nullable: true })
  @IsOptional()
  @IsIn(ORG_ROLE_VALUES)
  matchRole?: (typeof ORG_ROLES)[number];

  @ApiProperty({ type: String, required: false, enum: ['INVITED', 'UNKNOWN'], nullable: true })
  @IsOptional()
  @IsIn(['INVITED', 'UNKNOWN'])
  matchInviteStatus?: 'INVITED' | 'UNKNOWN';

  @ApiProperty({ type: String, required: false, enum: ['ADMIT', 'HOLD'] })
  @IsOptional()
  @IsIn(['ADMIT', 'HOLD'])
  outcome?: 'ADMIT' | 'HOLD';

  @ApiProperty({ type: Boolean, required: false })
  @IsOptional()
  @IsBoolean()
  enabled?: boolean;
}

export class AutoAdmitRuleDto {
  @ApiProperty({ type: String, format: 'uuid' })
  id!: string;

  @ApiProperty({ type: String, enum: ['ORG', 'MEETING'] })
  scope!: 'ORG' | 'MEETING';

  @ApiProperty({ type: String, nullable: true })
  meetingId!: string | null;

  @ApiProperty({ type: String, nullable: true, enum: ORG_ROLE_VALUES })
  matchRole!: (typeof ORG_ROLES)[number] | null;

  @ApiProperty({ type: String, nullable: true, enum: ['INVITED', 'UNKNOWN'] })
  matchInviteStatus!: 'INVITED' | 'UNKNOWN' | null;

  @ApiProperty({ type: String, enum: ['ADMIT', 'HOLD'] })
  outcome!: 'ADMIT' | 'HOLD';

  @ApiProperty({ type: Boolean })
  enabled!: boolean;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: string;
}

export class AutoAdmitRuleResponseDto {
  @ApiProperty({ type: AutoAdmitRuleDto })
  rule!: AutoAdmitRuleDto;
}

export class AutoAdmitRuleListResponseDto {
  @ApiProperty({ type: [AutoAdmitRuleDto] })
  items!: AutoAdmitRuleDto[];
}

export class CreatePreScreeningGrantDto {
  @ApiProperty({ type: String, format: 'uuid' })
  @IsString()
  @MinLength(1)
  assistantAccountId!: string;
}

export class PreScreeningGrantDto {
  @ApiProperty({ type: String, format: 'uuid' })
  id!: string;

  @ApiProperty({ type: String, format: 'uuid' })
  meetingId!: string;

  @ApiProperty({ type: String })
  assistantAccountId!: string;

  @ApiProperty({ type: String })
  grantedByAccountId!: string;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: string;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  revokedAt!: string | null;
}

export class PreScreeningGrantResponseDto {
  @ApiProperty({ type: PreScreeningGrantDto })
  grant!: PreScreeningGrantDto;
}

export class PreScreeningGrantListResponseDto {
  @ApiProperty({ type: [PreScreeningGrantDto] })
  items!: PreScreeningGrantDto[];
}
