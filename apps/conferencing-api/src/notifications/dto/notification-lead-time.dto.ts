import { ApiProperty } from '@nestjs/swagger';
import { ArrayMaxSize, IsArray, IsInt, Max, Min } from 'class-validator';

import {
  LEAD_TIME_MAX_COUNT,
  LEAD_TIME_MAX_MINUTES,
  LEAD_TIME_MIN_MINUTES,
} from '../builtin-templates.js';

/** The PUT body for the org reminder lead-time set (minutes before start). */
export class UpdateReminderLeadTimeDto {
  @ApiProperty({
    type: 'number',
    isArray: true,
    description: `Minutes before start; each ${LEAD_TIME_MIN_MINUTES}…${LEAD_TIME_MAX_MINUTES}; deduped; max ${LEAD_TIME_MAX_COUNT}.`,
  })
  @IsArray()
  @ArrayMaxSize(LEAD_TIME_MAX_COUNT)
  @IsInt({ each: true })
  @Min(LEAD_TIME_MIN_MINUTES, { each: true })
  @Max(LEAD_TIME_MAX_MINUTES, { each: true })
  offsetsMinutes!: number[];
}

/** The org reminder lead-time set + the vertical default hint + bounds. */
export class ReminderLeadTimeDto {
  @ApiProperty({ type: 'number', isArray: true })
  offsetsMinutes!: number[];

  @ApiProperty({ type: 'string', enum: ['ORG', 'DEFAULT'] })
  source!: 'ORG' | 'DEFAULT';

  @ApiProperty({ type: 'number', isArray: true })
  verticalDefaultMinutes!: number[];

  @ApiProperty({ type: 'number' })
  minMinutes!: number;

  @ApiProperty({ type: 'number' })
  maxMinutes!: number;

  @ApiProperty({ type: 'number' })
  maxCount!: number;
}
