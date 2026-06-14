import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';

const CALENDAR_PROVIDERS = ['GOOGLE', 'MICROSOFT'] as const;
const CONNECTION_STATUSES = ['CONNECTED', 'DISCONNECTED'] as const;

export type CalendarProviderValue = (typeof CALENDAR_PROVIDERS)[number];

/** The POST connect body (contracts/calendar.md). */
export class ConnectCalendarDto {
  @ApiProperty({ type: 'string', enum: CALENDAR_PROVIDERS })
  @IsIn(CALENDAR_PROVIDERS)
  provider!: CalendarProviderValue;

  @ApiPropertyOptional({ type: 'string' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  accountLabel?: string;
}

/** One calendar connection. */
export class CalendarConnectionDto {
  @ApiProperty({ type: 'string' })
  id!: string;

  @ApiProperty({ type: 'string', enum: CALENDAR_PROVIDERS })
  provider!: CalendarProviderValue;

  @ApiProperty({ type: 'string', enum: CONNECTION_STATUSES })
  status!: 'CONNECTED' | 'DISCONNECTED';

  @ApiProperty({ type: 'string', nullable: true })
  accountLabel!: string | null;

  @ApiProperty({ type: 'string', format: 'date-time' })
  createdAt!: string;
}

export class CalendarConnectionListDto {
  @ApiProperty({ type: CalendarConnectionDto, isArray: true })
  items!: CalendarConnectionDto[];
}

export { CALENDAR_PROVIDERS, CONNECTION_STATUSES };
