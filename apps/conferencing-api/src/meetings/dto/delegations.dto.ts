import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsUUID } from 'class-validator';

import { CursorPaginationQueryDto } from '../../common/pagination.js';

export class CreateDelegationRequestDto {
  @ApiProperty({ type: 'string', format: 'uuid' })
  @IsUUID()
  hostAccountId!: string;

  @ApiProperty({ type: 'string', format: 'uuid' })
  @IsUUID()
  assistantAccountId!: string;
}

export class DelegationDto {
  @ApiProperty({ type: 'string', format: 'uuid' })
  id!: string;

  @ApiProperty({ type: 'string', format: 'uuid' })
  hostAccountId!: string;

  @ApiProperty({ type: 'string', format: 'uuid' })
  assistantAccountId!: string;

  @ApiProperty({ type: 'string', format: 'uuid' })
  grantedByAccountId!: string;

  @ApiProperty({ type: 'string', format: 'date-time' })
  createdAt!: string;

  @ApiProperty({ type: 'string', format: 'date-time', nullable: true })
  revokedAt!: string | null;
}

export class CreateDelegationResponseDto {
  @ApiProperty({ type: DelegationDto })
  delegation!: DelegationDto;
}

export class ListDelegationsQueryDto extends CursorPaginationQueryDto {
  @ApiPropertyOptional({ type: 'string', format: 'uuid' })
  @IsOptional()
  @IsUUID()
  hostAccountId?: string;

  @ApiPropertyOptional({ type: 'string', format: 'uuid' })
  @IsOptional()
  @IsUUID()
  assistantAccountId?: string;
}

export class DelegationListResponseDto {
  @ApiProperty({ type: DelegationDto, isArray: true })
  items!: DelegationDto[];

  @ApiProperty({ type: 'string', nullable: true })
  nextCursor!: string | null;
}
