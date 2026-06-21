import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsEnum,
  IsInt,
  IsISO8601,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';

import { CursorPaginationQueryDto } from '../../common/pagination.js';

/** Discriminator for the create request. */
export enum MeetingTypeDto {
  INSTANT = 'INSTANT',
  SCHEDULED = 'SCHEDULED',
  RECURRING = 'RECURRING',
}

export enum RecurrenceFreqDto {
  DAILY = 'DAILY',
  WEEKLY = 'WEEKLY',
  MONTHLY = 'MONTHLY',
}

export class RecurrenceInputDto {
  @ApiProperty({ enum: RecurrenceFreqDto })
  @IsEnum(RecurrenceFreqDto)
  freq!: RecurrenceFreqDto;

  @ApiPropertyOptional({ type: 'integer', minimum: 1, default: 1 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(366)
  interval?: number;

  @ApiPropertyOptional({
    type: 'integer',
    isArray: true,
    description: '0=MO..6=SU (weekly BYDAY)',
  })
  @IsOptional()
  @IsArray()
  @IsInt({ each: true })
  @Min(0, { each: true })
  @Max(6, { each: true })
  byWeekday?: number[];

  @ApiPropertyOptional({
    type: 'integer',
    minimum: 1,
    description: 'Terminate after N occurrences',
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(1000)
  count?: number;

  @ApiPropertyOptional({
    type: 'string',
    format: 'date-time',
    description: 'Terminate by UTC instant of last allowed start',
  })
  @IsOptional()
  @IsISO8601()
  until?: string;
}

export class CreateMeetingRequestDto {
  @ApiProperty({ enum: MeetingTypeDto })
  @IsEnum(MeetingTypeDto)
  type!: MeetingTypeDto;

  @ApiProperty({ type: 'string', minLength: 1, maxLength: 200 })
  @IsString()
  @Length(1, 200)
  title!: string;

  @ApiProperty({
    type: 'integer',
    minimum: 1,
    description: 'Positive duration in minutes (FR-004)',
  })
  @IsInt()
  @Min(1)
  durationMinutes!: number;

  @ApiPropertyOptional({
    type: 'string',
    description: 'IANA timezone id; defaults to org.defaultTimezone (FR-010)',
  })
  @IsOptional()
  @IsString()
  @Length(1, 64)
  timezone?: string;

  @ApiPropertyOptional({
    type: 'string',
    format: 'date-time',
    description: 'SCHEDULED start (UTC ISO-8601)',
  })
  @IsOptional()
  @IsISO8601()
  startsAt?: string;

  @ApiPropertyOptional({
    type: 'string',
    description: 'RECURRING first start as wall-clock in `timezone` (e.g. 2026-06-16T16:00)',
  })
  @IsOptional()
  @IsString()
  @Length(1, 32)
  firstStartLocal?: string;

  @ApiPropertyOptional({ type: RecurrenceInputDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => RecurrenceInputDto)
  recurrence?: RecurrenceInputDto;

  @ApiPropertyOptional({
    type: 'integer',
    isArray: true,
    description: 'Reminder offsets in minutes before start (defaults from env)',
  })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(0)
  @ArrayMaxSize(10)
  @IsInt({ each: true })
  @Min(1, { each: true })
  reminderOffsetsMinutes?: number[];

  @ApiPropertyOptional({
    type: 'string',
    format: 'uuid',
    description: 'Optional vertical-template reference (R10/C8)',
  })
  @IsOptional()
  @IsUUID()
  templateId?: string;

  @ApiPropertyOptional({
    type: 'string',
    format: 'uuid',
    description: 'Delegated scheduling: the host the meeting is for (FR-027)',
  })
  @IsOptional()
  @IsUUID()
  hostAccountId?: string;
}

// --- Response DTOs ----------------------------------------------------------

export class RecurrenceDto {
  @ApiProperty({ enum: RecurrenceFreqDto })
  freq!: RecurrenceFreqDto;

  @ApiProperty({ type: 'integer' })
  interval!: number;

  @ApiProperty({ type: 'integer', isArray: true })
  byWeekday!: number[];

  @ApiProperty({ type: 'integer', nullable: true })
  count!: number | null;

  @ApiProperty({ type: 'string', format: 'date-time', nullable: true })
  until!: string | null;
}

export class MeetingDto {
  @ApiProperty({ type: 'string', format: 'uuid' })
  id!: string;

  @ApiProperty({ type: 'string', format: 'uuid' })
  organizationId!: string;

  @ApiProperty({ enum: MeetingTypeDto })
  type!: MeetingTypeDto;

  @ApiProperty({ type: 'string', enum: ['SCHEDULED', 'STARTED', 'ENDED', 'CANCELLED'] })
  status!: 'SCHEDULED' | 'STARTED' | 'ENDED' | 'CANCELLED';

  @ApiProperty({ type: 'string' })
  title!: string;

  @ApiProperty({ type: 'string' })
  timezone!: string;

  @ApiProperty({ type: 'integer' })
  durationMinutes!: number;

  @ApiProperty({ type: 'string', format: 'uuid' })
  hostAccountId!: string;

  @ApiProperty({ type: 'string', format: 'uuid' })
  createdByAccountId!: string;

  @ApiProperty({ type: 'string' })
  admissionPolicy!: string;

  @ApiProperty({ type: 'boolean' })
  recordingDefault!: boolean;

  @ApiProperty({ type: 'string' })
  layoutMode!: string;

  @ApiProperty({ type: 'string', format: 'uuid', nullable: true })
  templateId!: string | null;

  @ApiProperty({ type: 'string', isArray: true })
  requiredSteps!: string[];

  @ApiPropertyOptional({ type: RecurrenceDto, nullable: true })
  recurrence?: RecurrenceDto | null;

  @ApiProperty({ type: 'string', format: 'date-time' })
  createdAt!: string;

  @ApiProperty({ type: 'string', format: 'date-time' })
  updatedAt!: string;

  @ApiProperty({ type: 'string', format: 'date-time', nullable: true })
  startedAt!: string | null;

  @ApiProperty({ type: 'string', format: 'date-time', nullable: true })
  endedAt!: string | null;

  @ApiProperty({ type: 'string', format: 'date-time', nullable: true })
  cancelledAt!: string | null;
}

export class MeetingSummaryDto {
  @ApiProperty({ type: 'string', format: 'uuid' })
  id!: string;

  @ApiProperty({ enum: MeetingTypeDto })
  type!: MeetingTypeDto;

  @ApiProperty({ type: 'string', enum: ['SCHEDULED', 'STARTED', 'ENDED', 'CANCELLED'] })
  status!: 'SCHEDULED' | 'STARTED' | 'ENDED' | 'CANCELLED';

  @ApiProperty({ type: 'string' })
  title!: string;

  @ApiProperty({ type: 'string' })
  timezone!: string;

  @ApiProperty({ type: 'integer' })
  durationMinutes!: number;

  @ApiProperty({ type: 'string', format: 'uuid' })
  hostAccountId!: string;

  @ApiProperty({ type: 'string', format: 'date-time', nullable: true })
  nextOccurrenceStartsAt!: string | null;

  @ApiProperty({ type: 'string', format: 'date-time' })
  createdAt!: string;
}

export class OccurrenceDto {
  @ApiProperty({ type: 'string', format: 'uuid' })
  id!: string;

  @ApiProperty({ type: 'string', format: 'uuid' })
  meetingId!: string;

  @ApiProperty({ type: 'string', format: 'date-time', description: 'Absolute UTC instant' })
  startsAt!: string;

  @ApiProperty({ type: 'integer' })
  durationMinutes!: number;

  @ApiProperty({ type: 'string' })
  timezone!: string;

  @ApiProperty({ type: 'string', enum: ['SCHEDULED', 'STARTED', 'ENDED', 'CANCELLED', 'SKIPPED'] })
  status!: 'SCHEDULED' | 'STARTED' | 'ENDED' | 'CANCELLED' | 'SKIPPED';

  @ApiProperty({ type: 'integer' })
  sequence!: number;

  @ApiProperty({ type: 'boolean' })
  isOverride!: boolean;

  @ApiProperty({ type: 'string', format: 'date-time', nullable: true })
  originalStartsAt!: string | null;
}

export class JoinLinkDto {
  @ApiProperty({ type: 'string', format: 'uuid' })
  id!: string;

  @ApiProperty({ type: 'string', enum: ['HOST', 'PARTICIPANT'] })
  role!: 'HOST' | 'PARTICIPANT';

  @ApiProperty({ type: 'string', format: 'uuid' })
  meetingId!: string;

  @ApiProperty({ type: 'string', format: 'uuid', nullable: true })
  occurrenceId!: string | null;

  @ApiPropertyOptional({
    type: 'string',
    nullable: true,
    description:
      'Full shareable URL carrying the raw token — returned ONLY at issuance; omitted on list',
  })
  url?: string | null;

  @ApiProperty({ type: 'string', format: 'date-time' })
  validFrom!: string;

  @ApiProperty({ type: 'string', format: 'date-time' })
  validUntil!: string;

  @ApiProperty({ type: 'string', format: 'date-time', nullable: true })
  revokedAt!: string | null;
}

export class ConflictDto {
  @ApiProperty({ type: 'string', format: 'uuid' })
  meetingId!: string;

  @ApiProperty({ type: 'string', format: 'uuid' })
  occurrenceId!: string;

  @ApiProperty({ type: 'string', format: 'date-time' })
  startsAt!: string;

  @ApiProperty({ type: 'string' })
  title!: string;
}

export class CreateMeetingResponseDto {
  @ApiProperty({ type: MeetingDto })
  meeting!: MeetingDto;

  @ApiProperty({ type: OccurrenceDto, isArray: true })
  occurrences!: OccurrenceDto[];

  @ApiProperty({ type: JoinLinkDto, isArray: true })
  joinLinks!: JoinLinkDto[];

  @ApiProperty({ type: ConflictDto, isArray: true })
  conflicts!: ConflictDto[];
}

export class MeetingResponseDto {
  @ApiProperty({ type: MeetingDto })
  meeting!: MeetingDto;
}

export class MeetingListResponseDto {
  @ApiProperty({ type: MeetingSummaryDto, isArray: true })
  items!: MeetingSummaryDto[];

  @ApiProperty({ type: 'string', nullable: true })
  nextCursor!: string | null;
}

export class ListMeetingsQueryDto extends CursorPaginationQueryDto {
  @ApiPropertyOptional({ type: 'string', enum: ['SCHEDULED', 'STARTED', 'ENDED', 'CANCELLED'] })
  @IsOptional()
  @IsEnum({ SCHEDULED: 'SCHEDULED', STARTED: 'STARTED', ENDED: 'ENDED', CANCELLED: 'CANCELLED' })
  status?: 'SCHEDULED' | 'STARTED' | 'ENDED' | 'CANCELLED';

  @ApiPropertyOptional({ type: 'string', format: 'date-time' })
  @IsOptional()
  @IsISO8601()
  from?: string;

  @ApiPropertyOptional({ type: 'string', format: 'date-time' })
  @IsOptional()
  @IsISO8601()
  to?: string;

  @ApiPropertyOptional({ type: 'string', format: 'uuid' })
  @IsOptional()
  @IsUUID()
  hostAccountId?: string;
}

// --- Update / reschedule ----------------------------------------------------

export class UpdateMeetingRequestDto {
  @ApiPropertyOptional({ type: 'string', minLength: 1, maxLength: 200 })
  @IsOptional()
  @IsString()
  @Length(1, 200)
  title?: string;

  @ApiPropertyOptional({ type: 'integer', minimum: 1 })
  @IsOptional()
  @IsInt()
  @Min(1)
  durationMinutes?: number;

  @ApiPropertyOptional({ type: 'string' })
  @IsOptional()
  @IsString()
  @Length(1, 64)
  admissionPolicy?: string;

  @ApiPropertyOptional({ type: 'boolean' })
  @IsOptional()
  @IsBoolean()
  recordingDefault?: boolean;

  @ApiPropertyOptional({ type: 'string' })
  @IsOptional()
  @IsString()
  @Length(1, 64)
  layoutMode?: string;

  @ApiPropertyOptional({ type: 'integer', isArray: true })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  @IsInt({ each: true })
  @Min(1, { each: true })
  reminderOffsetsMinutes?: number[];
}

export class RescheduleMeetingRequestDto {
  @ApiProperty({ type: 'string', format: 'date-time' })
  @IsISO8601()
  startsAt!: string;

  @ApiPropertyOptional({ type: 'integer', minimum: 1 })
  @IsOptional()
  @IsInt()
  @Min(1)
  durationMinutes?: number;
}

export class RescheduleMeetingResponseDto {
  @ApiProperty({ type: MeetingDto })
  meeting!: MeetingDto;

  @ApiProperty({ type: OccurrenceDto })
  occurrence!: OccurrenceDto;
}
