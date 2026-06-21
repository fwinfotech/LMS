import { ApiProperty } from '@nestjs/swagger';

import { AuditEventViewDto } from '../../audit/dto/audit-events.dto.js';

/** Org-scoped key counts. */
export class DashboardCountsDto {
  @ApiProperty({ type: 'number' })
  members!: number;

  @ApiProperty({ type: 'number' })
  upcomingMeetings!: number;

  @ApiProperty({ type: 'number' })
  activeMeetings!: number;

  @ApiProperty({ type: 'number' })
  recordings!: number;

  @ApiProperty({ type: 'number' })
  openComplianceItems!: number;
}

/** The dashboard health summary (the band + score; detail is the compliance endpoint). */
export class HealthSummaryDto {
  @ApiProperty({ type: 'number' })
  score!: number;

  @ApiProperty({ type: 'string', enum: ['GOOD', 'FAIR', 'AT_RISK'] })
  band!: 'GOOD' | 'FAIR' | 'AT_RISK';
}

/** The checklist summary counts (the detail is the compliance endpoint). */
export class DashboardChecklistSummaryDto {
  @ApiProperty({ type: 'number' })
  pass!: number;

  @ApiProperty({ type: 'number' })
  attention!: number;
}

/** The dashboard composition (contracts/dashboard.md). Reads only. */
export class DashboardDto {
  @ApiProperty({ type: DashboardCountsDto })
  counts!: DashboardCountsDto;

  @ApiProperty({ type: AuditEventViewDto, isArray: true })
  recentActivity!: AuditEventViewDto[];

  @ApiProperty({ type: HealthSummaryDto })
  health!: HealthSummaryDto;

  @ApiProperty({ type: DashboardChecklistSummaryDto })
  checklistSummary!: DashboardChecklistSummaryDto;
}
