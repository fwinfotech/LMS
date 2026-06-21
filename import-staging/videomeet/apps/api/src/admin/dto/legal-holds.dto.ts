import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';
import { CursorPaginationQueryDto } from '../../common/pagination.js';
import {
  RETENTION_DATA_CLASSES,
  type RetentionDataClassValue,
} from './retention.dto.js';

const SCOPE_TYPES = ['SESSION', 'FILE'] as const;
const HOLD_STATUSES = ['ACTIVE', 'LIFTED'] as const;

/** One legal hold (list/place/lift item; contracts/legal-holds.md). */
export class LegalHoldDto {
  @ApiProperty({ type: 'string' })
  id!: string;

  @ApiProperty({ type: 'string', enum: RETENTION_DATA_CLASSES })
  dataClass!: RetentionDataClassValue;

  @ApiProperty({ type: 'string', enum: SCOPE_TYPES })
  scopeType!: 'SESSION' | 'FILE';

  @ApiProperty({ type: 'string' })
  scopeId!: string;

  @ApiProperty({ type: 'string', enum: HOLD_STATUSES })
  status!: 'ACTIVE' | 'LIFTED';

  @ApiProperty({ type: 'string', nullable: true })
  reason!: string | null;

  @ApiProperty({ type: 'string' })
  placedByAccountId!: string;

  @ApiProperty({ type: 'string', format: 'date-time' })
  placedAt!: string;

  @ApiProperty({ type: 'string', nullable: true })
  liftedByAccountId!: string | null;

  @ApiProperty({ type: 'string', format: 'date-time', nullable: true })
  liftedAt!: string | null;
}

/** A cursor page of holds. */
export class LegalHoldListDto {
  @ApiProperty({ type: LegalHoldDto, isArray: true })
  items!: LegalHoldDto[];

  @ApiProperty({ type: 'string', nullable: true })
  nextCursor!: string | null;
}

/** Filters for the list. */
export class ListLegalHoldsQueryDto extends CursorPaginationQueryDto {
  @ApiPropertyOptional({ type: 'string', enum: RETENTION_DATA_CLASSES })
  @IsOptional()
  @IsIn(RETENTION_DATA_CLASSES)
  dataClass?: RetentionDataClassValue;

  @ApiPropertyOptional({ type: 'string', enum: HOLD_STATUSES })
  @IsOptional()
  @IsIn(HOLD_STATUSES)
  status?: 'ACTIVE' | 'LIFTED';

  @ApiPropertyOptional({ type: 'string', enum: SCOPE_TYPES })
  @IsOptional()
  @IsIn(SCOPE_TYPES)
  scopeType?: 'SESSION' | 'FILE';

  @ApiPropertyOptional({ type: 'string' })
  @IsOptional()
  @IsString()
  scopeId?: string;
}

/** The POST (place) body. */
export class PlaceLegalHoldDto {
  @ApiProperty({ type: 'string', enum: RETENTION_DATA_CLASSES })
  @IsIn(RETENTION_DATA_CLASSES)
  dataClass!: RetentionDataClassValue;

  @ApiProperty({ type: 'string', enum: SCOPE_TYPES })
  @IsIn(SCOPE_TYPES)
  scopeType!: 'SESSION' | 'FILE';

  @ApiProperty({ type: 'string' })
  @IsString()
  scopeId!: string;

  @ApiPropertyOptional({ type: 'string' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}

/** The POST :id/lift body. */
export class LiftLegalHoldDto {
  @ApiPropertyOptional({ type: 'string' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}

export { SCOPE_TYPES, HOLD_STATUSES };
