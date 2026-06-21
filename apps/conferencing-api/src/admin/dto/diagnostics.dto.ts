import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

import { CursorPaginationQueryDto } from '../../common/pagination.js';

/** One operational component's health (contracts/diagnostics.md). */
export class ComponentHealthDto {
  @ApiProperty({ type: 'string' })
  name!: string;

  @ApiProperty({ type: 'string', enum: ['UP', 'DEGRADED', 'DOWN'] })
  status!: 'UP' | 'DEGRADED' | 'DOWN';

  @ApiPropertyOptional({ type: 'string' })
  detail?: string;
}

/** The org operational health snapshot — no content, no secrets (FR-016/FR-018). */
export class OperationalHealthDto {
  @ApiProperty({ type: ComponentHealthDto, isArray: true })
  components!: ComponentHealthDto[];

  @ApiProperty({ type: 'string', format: 'date-time' })
  checkedAt!: string;
}

/**
 * The diagnostics timeline query — limit/cursor only. There is deliberately NO `view`
 * param: the SUPPORT redaction profile is FORCED server-side (a support request only
 * ever redacts MORE), so the caller cannot ask for less redaction.
 */
export class DiagnosticsTimelineQueryDto extends CursorPaginationQueryDto {}
