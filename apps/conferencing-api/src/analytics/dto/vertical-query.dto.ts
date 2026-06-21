import { ApiPropertyOptional } from '@nestjs/swagger';
import { TemplateVertical } from '@repo/conferencing-db';
import { IsIn, IsOptional } from 'class-validator';

import { AnalyticsRangeQueryDto } from './analytics-query.dto.js';

export const VERTICAL_VALUES = ['LEGAL', 'THERAPY', 'EDUCATION', 'FITNESS'] as const;

/** Vertical query (US5) — range + an optional vertical override (preview). */
export class VerticalQueryDto extends AnalyticsRangeQueryDto {
  @ApiPropertyOptional({
    description: 'Override the org active vertical (preview). Default = the org active vertical.',
    enum: VERTICAL_VALUES,
  })
  @IsOptional()
  @IsIn(VERTICAL_VALUES)
  vertical?: TemplateVertical;
}
