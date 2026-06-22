import { ApiProperty } from '@nestjs/swagger';

/** One health-score contributor (the weighted inputs). */
export class ContributorDto {
  @ApiProperty({ type: 'string' })
  key!: string;

  @ApiProperty({ type: 'number' })
  weight!: number;

  @ApiProperty({ type: 'number' })
  value!: number;
}

/** The full health detail (score + band + contributors). */
export class HealthDetailDto {
  @ApiProperty({ type: 'number' })
  score!: number;

  @ApiProperty({ type: 'string', enum: ['GOOD', 'FAIR', 'AT_RISK'] })
  band!: 'GOOD' | 'FAIR' | 'AT_RISK';

  @ApiProperty({ type: ContributorDto, isArray: true })
  contributors!: ContributorDto[];
}

/** One compliance-checklist item (PASS/ATTENTION + explanation + remediation link). */
export class ChecklistItemDto {
  @ApiProperty({ type: 'string' })
  id!: string;

  @ApiProperty({ type: 'string', enum: ['PASS', 'ATTENTION'] })
  status!: 'PASS' | 'ATTENTION';

  @ApiProperty({ type: 'string' })
  explanationKey!: string;

  @ApiProperty({ type: 'string' })
  remediationSection!: string;
}

/** The checklist summary counts. */
export class ChecklistSummaryDto {
  @ApiProperty({ type: 'number' })
  pass!: number;

  @ApiProperty({ type: 'number' })
  attention!: number;
}

/** The checklist (items + summary). */
export class ChecklistDto {
  @ApiProperty({ type: ChecklistItemDto, isArray: true })
  items!: ChecklistItemDto[];

  @ApiProperty({ type: ChecklistSummaryDto })
  summary!: ChecklistSummaryDto;
}

/** The full compliance response (health detail + checklist). */
export class ComplianceDto {
  @ApiProperty({ type: HealthDetailDto })
  health!: HealthDetailDto;

  @ApiProperty({ type: ChecklistDto })
  checklist!: ChecklistDto;
}
