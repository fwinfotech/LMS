import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';

import { CursorPaginationQueryDto } from '../../common/pagination.js';

/** The redacted subject/actor view of a consent record (auditor evidence). */
export class ConsentPartyDto {
  @ApiProperty({ type: 'string', enum: ['ACCOUNT', 'GUEST', 'SYSTEM'] })
  type!: 'ACCOUNT' | 'GUEST' | 'SYSTEM';

  @ApiPropertyOptional({ type: 'string', format: 'uuid' })
  accountId?: string;

  @ApiPropertyOptional({ type: 'string', format: 'uuid' })
  guestId?: string;
}

/** One acceptance/decline/withdraw record (self-describing evidence). */
export class ConsentAcceptanceItemDto {
  @ApiProperty({ type: 'string', format: 'uuid' })
  recordId!: string;

  @ApiProperty({ type: 'string', format: 'uuid' })
  policyId!: string;

  @ApiProperty({ type: 'string' })
  policyKey!: string;

  @ApiProperty({ type: 'integer', description: 'The EXACT version (auditor can tell v1 from v2)' })
  version!: number;

  @ApiProperty({ type: 'string', enum: ['ACCEPT', 'DECLINE', 'WITHDRAW'] })
  decision!: 'ACCEPT' | 'DECLINE' | 'WITHDRAW';

  @ApiProperty({ type: ConsentPartyDto })
  subject!: ConsentPartyDto;

  @ApiProperty({ type: ConsentPartyDto })
  actor!: ConsentPartyDto;

  @ApiProperty({ type: 'string', nullable: true })
  onBehalfBasis!: string | null;

  @ApiProperty({ type: 'string', nullable: true })
  relationship!: string | null;

  @ApiProperty({ type: 'string', format: 'uuid', nullable: true })
  meetingId!: string | null;

  // --- Feature 023 — acknowledgment provenance (additive, null-safe for legacy rows). The
  // presented locale + acknowledgment method are surfaced for evidence; the raw
  // acknowledgmentText is INTENTIONALLY NOT surfaced here (retained on the record only). ---
  @ApiProperty({
    type: 'string',
    nullable: true,
    description: 'The locale the notice was presented in (null for legacy rows)',
  })
  presentedLocale!: string | null;

  @ApiProperty({
    type: 'string',
    nullable: true,
    description: 'How the subject acknowledged (null for legacy rows)',
  })
  acknowledgmentMethod!: string | null;

  @ApiProperty({ type: 'string', format: 'date-time' })
  createdAt!: string;
}

export class ConsentAcceptanceListDto {
  @ApiProperty({ type: ConsentAcceptanceItemDto, isArray: true })
  items!: ConsentAcceptanceItemDto[];

  @ApiProperty({ type: 'string', nullable: true })
  nextCursor!: string | null;
}

/** Acceptances list query (version/decision/subjectKey filters + cursor pagination). */
export class ListAcceptancesQueryDto extends CursorPaginationQueryDto {
  @ApiPropertyOptional({ type: 'integer' })
  @IsOptional()
  @IsString()
  version?: string;

  @ApiPropertyOptional({ type: 'string', enum: ['ACCEPT', 'DECLINE', 'WITHDRAW'] })
  @IsOptional()
  @IsIn(['ACCEPT', 'DECLINE', 'WITHDRAW'])
  decision?: 'ACCEPT' | 'DECLINE' | 'WITHDRAW';

  @ApiPropertyOptional({ type: 'string' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  subjectKey?: string;
}

/** Export query (format switch — the 006/009 export precedent). */
export class ExportAcceptancesQueryDto {
  @ApiPropertyOptional({ type: 'string', enum: ['json', 'csv'] })
  @IsOptional()
  @IsIn(['json', 'csv'])
  format?: 'json' | 'csv';
}
