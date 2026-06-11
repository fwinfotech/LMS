import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsArray,
  IsISO8601,
  IsOptional,
  IsString,
  IsUUID,
  MinLength,
} from 'class-validator';
import { CursorPaginationQueryDto } from '../../common/pagination.js';

export class ListAuditEventsQueryDto extends CursorPaginationQueryDto {
  @ApiPropertyOptional({
    type: 'string',
    isArray: true,
    description: 'Catalog action(s), e.g. invitation.accepted (repeatable)',
  })
  @IsOptional()
  @Transform(({ value }) =>
    Array.isArray(value) ? value : typeof value === 'string' ? [value] : value,
  )
  @IsArray()
  @IsString({ each: true })
  action?: string[];

  @ApiPropertyOptional({ type: 'string', format: 'uuid' })
  @IsOptional()
  @IsUUID()
  actorAccountId?: string;

  @ApiPropertyOptional({ type: 'string' })
  @IsOptional()
  @IsString()
  @MinLength(1)
  targetType?: string;

  @ApiPropertyOptional({ type: 'string' })
  @IsOptional()
  @IsString()
  @MinLength(1)
  targetId?: string;

  @ApiPropertyOptional({
    type: 'string',
    format: 'uuid',
    description:
      "Convenience: events whose target resolves to this account — powers the per-member access history (SC-010)",
  })
  @IsOptional()
  @IsUUID()
  targetAccountId?: string;

  @ApiPropertyOptional({ type: 'string', format: 'date-time' })
  @IsOptional()
  @IsISO8601()
  from?: string;

  @ApiPropertyOptional({ type: 'string', format: 'date-time' })
  @IsOptional()
  @IsISO8601()
  to?: string;
}

export class AuditActorViewDto {
  @ApiProperty({ type: 'string', enum: ['ACCOUNT', 'GUEST', 'SYSTEM'] })
  type!: 'ACCOUNT' | 'GUEST' | 'SYSTEM';

  @ApiPropertyOptional({ type: 'string', format: 'uuid' })
  accountId?: string;

  @ApiPropertyOptional({ type: 'string', format: 'uuid' })
  guestId?: string;

  @ApiPropertyOptional({ type: 'string' })
  displayName?: string;

  @ApiProperty({ type: 'string', enum: ['member', 'guest', 'system'], description: 'FR-038 — guests visually/semantically distinguished' })
  kind!: 'member' | 'guest' | 'system';
}

export class AuditTargetViewDto {
  @ApiProperty({ type: 'string' })
  type!: string;

  @ApiProperty({ type: 'string' })
  id!: string;

  @ApiPropertyOptional({ type: 'string', format: 'uuid' })
  accountId?: string;

  @ApiPropertyOptional({ type: 'string' })
  displayName?: string;
}

export class AuditEventViewDto {
  @ApiProperty({ type: 'string', format: 'uuid' })
  id!: string;

  @ApiProperty({ type: 'string' })
  action!: string;

  @ApiProperty({ type: AuditActorViewDto })
  actor!: AuditActorViewDto;

  @ApiProperty({ type: AuditTargetViewDto, nullable: true })
  target!: AuditTargetViewDto | null;

  @ApiProperty({ type: 'object', additionalProperties: true, nullable: true })
  oldValue!: Record<string, unknown> | null;

  @ApiProperty({ type: 'object', additionalProperties: true, nullable: true })
  newValue!: Record<string, unknown> | null;

  @ApiProperty({ type: 'string' })
  correlationId!: string;

  @ApiProperty({ type: 'string', format: 'date-time' })
  createdAt!: string;
}

export class AuditEventListResponseDto {
  @ApiProperty({ type: AuditEventViewDto, isArray: true })
  items!: AuditEventViewDto[];

  @ApiProperty({ type: 'string', nullable: true })
  nextCursor!: string | null;
}
