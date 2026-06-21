import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsBoolean, IsInt, IsISO8601, IsOptional, Min, ValidateNested } from 'class-validator';

import { CursorPaginationQueryDto } from '../../common/pagination.js';
import { MeetingDto, OccurrenceDto, RecurrenceInputDto } from './meetings.dto.js';

export class ListOccurrencesQueryDto extends CursorPaginationQueryDto {
  @ApiPropertyOptional({ type: 'string', format: 'date-time' })
  @IsOptional()
  @IsISO8601()
  from?: string;

  @ApiPropertyOptional({ type: 'string', format: 'date-time' })
  @IsOptional()
  @IsISO8601()
  to?: string;

  @ApiPropertyOptional({
    type: 'string',
    enum: ['SCHEDULED', 'STARTED', 'ENDED', 'CANCELLED', 'SKIPPED'],
  })
  @IsOptional()
  status?: 'SCHEDULED' | 'STARTED' | 'ENDED' | 'CANCELLED' | 'SKIPPED';
}

export class OccurrenceListResponseDto {
  @ApiProperty({ type: OccurrenceDto, isArray: true })
  items!: OccurrenceDto[];

  @ApiProperty({ type: 'string', nullable: true })
  nextCursor!: string | null;
}

export class OccurrenceResponseDto {
  @ApiProperty({ type: OccurrenceDto })
  occurrence!: OccurrenceDto;
}

export class UpdateOccurrenceRequestDto {
  @ApiPropertyOptional({
    type: 'string',
    format: 'date-time',
    description: 'New absolute UTC start (single-occurrence reschedule)',
  })
  @IsOptional()
  @IsISO8601()
  startsAt?: string;

  @ApiPropertyOptional({ type: 'integer', minimum: 1 })
  @IsOptional()
  @IsInt()
  @Min(1)
  durationMinutes?: number;
}

export class UpdateSeriesRequestDto {
  @ApiPropertyOptional({
    type: 'string',
    description: 'New wall-clock first start in the meeting timezone (re-anchors future slots)',
  })
  @IsOptional()
  firstStartLocal?: string;

  @ApiPropertyOptional({ type: 'integer', minimum: 1 })
  @IsOptional()
  @IsInt()
  @Min(1)
  durationMinutes?: number;

  @ApiPropertyOptional({ type: RecurrenceInputDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => RecurrenceInputDto)
  recurrence?: RecurrenceInputDto;

  @ApiPropertyOptional({
    type: 'boolean',
    description: 'When true, previously overridden occurrences revert to the series default',
  })
  @IsOptional()
  @IsBoolean()
  resetOverrides?: boolean;
}

export class SeriesUpdateResponseDto {
  @ApiProperty({ type: MeetingDto })
  meeting!: MeetingDto;

  @ApiProperty({ type: OccurrenceDto, isArray: true })
  occurrences!: OccurrenceDto[];
}
