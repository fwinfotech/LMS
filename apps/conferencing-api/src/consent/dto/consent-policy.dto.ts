import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsISO8601,
  IsObject,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';

const VERTICALS = ['LEGAL', 'THERAPY', 'EDUCATION', 'FITNESS'] as const;
const AUDIENCE_ROLES = ['OWNER', 'ADMIN', 'HOST', 'ASSISTANT', 'PARTICIPANT', 'AUDITOR'] as const;

/** The published version payload (an immutable child of a policy). */
export class ConsentVersionInputDto {
  @ApiProperty({
    type: 'integer',
    minimum: 1,
    description: 'Monotonic; must be 1 on create, strictly greater on publish',
  })
  @IsInt()
  @Min(1)
  version!: number;

  @ApiProperty({
    type: 'string',
    format: 'date-time',
    description: 'When this version becomes governing (may be future-dated)',
  })
  @IsISO8601()
  effectiveFrom!: string;

  @ApiProperty({ type: 'string', description: 'The niche-aware base body i18n key' })
  @IsString()
  @MinLength(1)
  @MaxLength(300)
  bodyI18nKey!: string;

  @ApiPropertyOptional({
    type: 'object',
    additionalProperties: { type: 'string' },
    nullable: true,
    description: 'Org-authored body overrides per locale; >=1 localization required',
  })
  @IsOptional()
  @IsObject()
  bodyByLocale?: Record<string, string>;

  @ApiProperty({ type: 'string', description: 'The affirmative acknowledgment label i18n key' })
  @IsString()
  @MinLength(1)
  @MaxLength(300)
  acknowledgmentLabelI18nKey!: string;
}

/** Author a new policy (+ its v1). */
export class CreateConsentPolicyDto {
  @ApiProperty({
    type: 'string',
    description: 'Stable logical key (unique per org); templates reference it',
  })
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  @Matches(/^[a-z0-9][a-z0-9._-]*$/i, {
    message: 'key must be a stable slug (letters, digits, . _ -)',
  })
  key!: string;

  @ApiProperty({ type: 'string', enum: VERTICALS })
  @IsIn(VERTICALS)
  vertical!: (typeof VERTICALS)[number];

  @ApiPropertyOptional({
    type: 'string',
    enum: AUDIENCE_ROLES,
    nullable: true,
    description: 'null = all audiences',
  })
  @IsOptional()
  @IsIn(AUDIENCE_ROLES)
  audienceRole?: (typeof AUDIENCE_ROLES)[number];

  @ApiProperty({ type: 'string' })
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  name!: string;

  @ApiPropertyOptional({ type: 'string' })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description?: string;

  @ApiProperty({ type: ConsentVersionInputDto })
  @ValidateNested()
  @Type(() => ConsentVersionInputDto)
  version!: ConsentVersionInputDto;
}

/** Publish a new version of an existing policy. */
export class PublishConsentVersionDto extends ConsentVersionInputDto {}

/** One published version (read shape). */
export class ConsentVersionDto {
  @ApiProperty({ type: 'string', format: 'uuid' })
  id!: string;

  @ApiProperty({ type: 'integer' })
  version!: number;

  @ApiProperty({ type: 'string', format: 'date-time' })
  effectiveFrom!: string;

  @ApiProperty({ type: 'string' })
  bodyI18nKey!: string;

  @ApiProperty({ type: 'object', additionalProperties: { type: 'string' }, nullable: true })
  bodyByLocale!: Record<string, string> | null;

  @ApiProperty({ type: 'string' })
  acknowledgmentLabelI18nKey!: string;

  @ApiProperty({ type: 'string', format: 'uuid' })
  publishedByAccountId!: string;

  @ApiProperty({ type: 'string', format: 'date-time' })
  createdAt!: string;
}

/** A policy summary (the org catalog list). */
export class ConsentPolicySummaryDto {
  @ApiProperty({ type: 'string', format: 'uuid' })
  id!: string;

  @ApiProperty({ type: 'string' })
  key!: string;

  @ApiProperty({ type: 'string', enum: VERTICALS })
  vertical!: string;

  @ApiProperty({ type: 'string', enum: AUDIENCE_ROLES, nullable: true })
  audienceRole!: string | null;

  @ApiProperty({ type: 'string' })
  name!: string;

  @ApiProperty({ type: 'string', enum: ['ACTIVE', 'RETIRED'] })
  status!: 'ACTIVE' | 'RETIRED';

  @ApiProperty({
    type: 'integer',
    nullable: true,
    description: 'The greatest published version, or null',
  })
  latestVersion!: number | null;

  @ApiProperty({ type: 'string', format: 'date-time', nullable: true })
  latestEffectiveFrom!: string | null;

  @ApiProperty({
    type: 'integer',
    nullable: true,
    description: 'The currently-effective version (effectiveFrom <= now), or null',
  })
  currentlyEffectiveVersion!: number | null;
}

export class ConsentPolicyListDto {
  @ApiProperty({ type: ConsentPolicySummaryDto, isArray: true })
  policies!: ConsentPolicySummaryDto[];
}

/** A policy + its full ordered versions array. */
export class ConsentPolicyDetailDto {
  @ApiProperty({ type: 'string', format: 'uuid' })
  id!: string;

  @ApiProperty({ type: 'string' })
  key!: string;

  @ApiProperty({ type: 'string', enum: VERTICALS })
  vertical!: string;

  @ApiProperty({ type: 'string', enum: AUDIENCE_ROLES, nullable: true })
  audienceRole!: string | null;

  @ApiProperty({ type: 'string' })
  name!: string;

  @ApiProperty({ type: 'string', nullable: true })
  description!: string | null;

  @ApiProperty({ type: 'string', enum: ['ACTIVE', 'RETIRED'] })
  status!: 'ACTIVE' | 'RETIRED';

  @ApiProperty({ type: 'string', format: 'uuid' })
  createdByAccountId!: string;

  @ApiProperty({ type: 'string', format: 'date-time' })
  createdAt!: string;

  @ApiProperty({ type: ConsentVersionDto, isArray: true })
  versions!: ConsentVersionDto[];
}

/** List query (status/vertical filters). */
export class ListConsentPoliciesQueryDto {
  @ApiPropertyOptional({ type: 'string', enum: ['ACTIVE', 'RETIRED'] })
  @IsOptional()
  @IsIn(['ACTIVE', 'RETIRED'])
  status?: 'ACTIVE' | 'RETIRED';

  @ApiPropertyOptional({ type: 'string', enum: VERTICALS })
  @IsOptional()
  @IsIn(VERTICALS)
  vertical?: (typeof VERTICALS)[number];
}
