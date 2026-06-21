import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsUUID } from 'class-validator';

import { CursorPaginationQueryDto } from '../../common/pagination.js';

export class ListRemindersQueryDto extends CursorPaginationQueryDto {
  @ApiPropertyOptional({ type: 'string', format: 'uuid' })
  @IsOptional()
  @IsUUID()
  occurrenceId?: string;

  @ApiPropertyOptional({ type: 'string', enum: ['PENDING', 'FIRED', 'CANCELLED', 'SKIPPED'] })
  @IsOptional()
  state?: 'PENDING' | 'FIRED' | 'CANCELLED' | 'SKIPPED';
}

export class ReminderDto {
  @ApiProperty({ type: 'string', format: 'uuid' })
  id!: string;

  @ApiProperty({ type: 'string', format: 'uuid' })
  occurrenceId!: string;

  @ApiProperty({ type: 'integer' })
  offsetMinutes!: number;

  @ApiProperty({ type: 'string', format: 'date-time' })
  dueAt!: string;

  @ApiProperty({ type: 'string', enum: ['EMAIL'] })
  channel!: 'EMAIL';

  @ApiProperty({ type: 'string', enum: ['ALL', 'HOST', 'PARTICIPANTS'] })
  recipientScope!: 'ALL' | 'HOST' | 'PARTICIPANTS';

  @ApiProperty({ type: 'string', enum: ['PENDING', 'FIRED', 'CANCELLED', 'SKIPPED'] })
  state!: 'PENDING' | 'FIRED' | 'CANCELLED' | 'SKIPPED';

  @ApiProperty({ type: 'string', format: 'date-time', nullable: true })
  firedAt!: string | null;

  @ApiProperty({ type: 'boolean' })
  stale!: boolean;
}

export class ReminderListResponseDto {
  @ApiProperty({ type: ReminderDto, isArray: true })
  items!: ReminderDto[];

  @ApiProperty({ type: 'string', nullable: true })
  nextCursor!: string | null;
}
