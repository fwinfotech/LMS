import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional } from 'class-validator';

/** One org-acceptance record (self-describing, version-pinned evidence). */
export class LegalAgreementAcceptanceItemDto {
  @ApiProperty({ type: 'string', format: 'uuid' })
  acceptanceId!: string;

  @ApiProperty({ type: 'string', format: 'uuid' })
  agreementId!: string;

  @ApiProperty({ type: 'string' })
  agreementKey!: string;

  @ApiProperty({ type: 'string', enum: ['TOS', 'PRIVACY', 'DPA', 'OTHER'] })
  agreementType!: string;

  @ApiProperty({
    type: 'integer',
    description: 'The EXACT accepted version (auditor can tell v1 from v2)',
  })
  version!: number;

  @ApiProperty({ type: 'string', format: 'uuid' })
  acceptedByAccountId!: string;

  @ApiProperty({
    type: 'string',
    nullable: true,
    description: 'Optional signatory name captured as evidence',
  })
  signerName!: string | null;

  @ApiProperty({
    type: 'string',
    nullable: true,
    description: 'Optional signatory title captured as evidence',
  })
  signerTitle!: string | null;

  @ApiProperty({ type: 'string', format: 'date-time' })
  acceptedAt!: string;
}

export class LegalAgreementAcceptanceListDto {
  @ApiProperty({ type: LegalAgreementAcceptanceItemDto, isArray: true })
  items!: LegalAgreementAcceptanceItemDto[];
}

/** Export query (format switch — the consent-export precedent). */
export class ExportLegalAcceptancesQueryDto {
  @ApiPropertyOptional({ type: 'string', enum: ['json', 'csv'] })
  @IsOptional()
  @IsIn(['json', 'csv'])
  format?: 'json' | 'csv';
}
