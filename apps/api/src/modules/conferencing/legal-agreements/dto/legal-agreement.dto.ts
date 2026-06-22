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

const AGREEMENT_TYPES = ['TOS', 'PRIVACY', 'DPA', 'OTHER'] as const;
const STATUSES = ['ACTIVE', 'RETIRED'] as const;

/** The published version payload (an immutable child of an agreement). */
export class LegalAgreementVersionInputDto {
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

  @ApiProperty({ type: 'string', description: 'The agreement-body i18n key' })
  @IsString()
  @MinLength(1)
  @MaxLength(300)
  bodyI18nKey!: string;

  @ApiPropertyOptional({
    type: 'object',
    additionalProperties: { type: 'string' },
    nullable: true,
    description: 'Org-authored body overrides per locale',
  })
  @IsOptional()
  @IsObject()
  bodyByLocale?: Record<string, string>;
}

/** Author a new agreement (+ its v1). */
export class CreateLegalAgreementDto {
  @ApiProperty({
    type: 'string',
    description: 'Stable logical key (unique per org)',
  })
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  @Matches(/^[a-z0-9][a-z0-9._-]*$/i, {
    message: 'key must be a stable slug (letters, digits, . _ -)',
  })
  key!: string;

  @ApiProperty({ type: 'string', enum: AGREEMENT_TYPES })
  @IsIn(AGREEMENT_TYPES)
  agreementType!: (typeof AGREEMENT_TYPES)[number];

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

  @ApiProperty({ type: LegalAgreementVersionInputDto })
  @ValidateNested()
  @Type(() => LegalAgreementVersionInputDto)
  version!: LegalAgreementVersionInputDto;
}

/** Publish a new version of an existing agreement. */
export class PublishLegalAgreementVersionDto extends LegalAgreementVersionInputDto {}

/** Record the org's acceptance of an agreement's currently-effective version. */
export class AcceptLegalAgreementDto {
  @ApiPropertyOptional({
    type: 'string',
    nullable: true,
    description: 'Optional signatory name captured as evidence (PII — never audited)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  signerName?: string;

  @ApiPropertyOptional({
    type: 'string',
    nullable: true,
    description: 'Optional signatory title captured as evidence (PII — never audited)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  signerTitle?: string;
}

/** One published version (read shape). */
export class LegalAgreementVersionDto {
  @ApiProperty({ type: 'string', format: 'uuid' })
  id!: string;

  @ApiProperty({ type: 'integer' })
  version!: number;

  @ApiProperty({ type: 'string', format: 'date-time' })
  effectiveFrom!: string;

  @ApiProperty({ type: 'string' })
  bodyI18nKey!: string;

  @ApiProperty({
    type: 'object',
    additionalProperties: { type: 'string' },
    nullable: true,
  })
  bodyByLocale!: Record<string, string> | null;

  @ApiProperty({ type: 'string', format: 'uuid' })
  publishedByAccountId!: string;

  @ApiProperty({ type: 'string', format: 'date-time' })
  createdAt!: string;
}

/** An agreement summary (the org catalog list). */
export class LegalAgreementSummaryDto {
  @ApiProperty({ type: 'string', format: 'uuid' })
  id!: string;

  @ApiProperty({ type: 'string' })
  key!: string;

  @ApiProperty({ type: 'string', enum: AGREEMENT_TYPES })
  agreementType!: string;

  @ApiProperty({ type: 'string' })
  name!: string;

  @ApiProperty({ type: 'string', enum: STATUSES })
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

export class LegalAgreementListDto {
  @ApiProperty({ type: LegalAgreementSummaryDto, isArray: true })
  agreements!: LegalAgreementSummaryDto[];
}

/** An agreement + its full ordered versions array. */
export class LegalAgreementDetailDto {
  @ApiProperty({ type: 'string', format: 'uuid' })
  id!: string;

  @ApiProperty({ type: 'string' })
  key!: string;

  @ApiProperty({ type: 'string', enum: AGREEMENT_TYPES })
  agreementType!: string;

  @ApiProperty({ type: 'string' })
  name!: string;

  @ApiProperty({ type: 'string', nullable: true })
  description!: string | null;

  @ApiProperty({ type: 'string', enum: STATUSES })
  status!: 'ACTIVE' | 'RETIRED';

  @ApiProperty({ type: 'string', format: 'uuid' })
  createdByAccountId!: string;

  @ApiProperty({ type: 'string', format: 'date-time' })
  createdAt!: string;

  @ApiProperty({
    type: 'integer',
    nullable: true,
    description: 'The currently-effective version (effectiveFrom <= now), or null',
  })
  currentlyEffectiveVersion!: number | null;

  @ApiProperty({ type: LegalAgreementVersionDto, isArray: true })
  versions!: LegalAgreementVersionDto[];
}

/** List query (status/type filters). */
export class ListLegalAgreementsQueryDto {
  @ApiPropertyOptional({ type: 'string', enum: STATUSES })
  @IsOptional()
  @IsIn(STATUSES)
  status?: 'ACTIVE' | 'RETIRED';

  @ApiPropertyOptional({ type: 'string', enum: AGREEMENT_TYPES })
  @IsOptional()
  @IsIn(AGREEMENT_TYPES)
  agreementType?: (typeof AGREEMENT_TYPES)[number];
}

/** One currently-effective published agreement for the @Public Trust Center. */
export class TrustCenterAgreementDto {
  @ApiProperty({ type: 'string' })
  key!: string;

  @ApiProperty({ type: 'string', enum: AGREEMENT_TYPES })
  agreementType!: string;

  @ApiProperty({ type: 'string' })
  name!: string;

  @ApiProperty({ type: 'integer' })
  version!: number;

  @ApiProperty({ type: 'string', format: 'date-time' })
  effectiveFrom!: string;

  @ApiProperty({ type: 'string' })
  bodyI18nKey!: string;

  @ApiProperty({
    type: 'object',
    additionalProperties: { type: 'string' },
    nullable: true,
  })
  bodyByLocale!: Record<string, string> | null;
}

export class TrustCenterDto {
  @ApiProperty({ type: TrustCenterAgreementDto, isArray: true })
  agreements!: TrustCenterAgreementDto[];
}
