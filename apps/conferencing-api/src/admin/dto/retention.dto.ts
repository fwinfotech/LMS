import { ApiProperty } from '@nestjs/swagger';
import { IsIn, IsInt, Min, ValidateIf } from 'class-validator';

/** The data classes (mirrors the Prisma RetentionDataClass enum). */
export const RETENTION_DATA_CLASSES = [
  'CHAT',
  'RECORDING',
  'FILE',
  'ATTENDANCE',
  'AUDIT_LOG',
  // Feature 016 — the delivery-log evidence class (no-premature-deletion safe default).
  'NOTIFICATION_LOG',
] as const;

export type RetentionDataClassValue = (typeof RETENTION_DATA_CLASSES)[number];

/** One data class's retention value + bounds (contracts/retention.md). */
export class RetentionItemDto {
  @ApiProperty({ type: 'string', enum: RETENTION_DATA_CLASSES })
  dataClass!: RetentionDataClassValue;

  @ApiProperty({ type: 'string', enum: ['DAYS', 'RETAIN'] })
  mode!: 'DAYS' | 'RETAIN';

  @ApiProperty({ type: 'number', nullable: true })
  retentionDays!: number | null;

  @ApiProperty({ type: 'string', enum: ['DEFAULT', 'ORG'] })
  source!: 'DEFAULT' | 'ORG';

  @ApiProperty({ type: 'number' })
  minDays!: number;

  @ApiProperty({ type: 'number', nullable: true })
  maxDays!: number | null;
}

/** The full retention list (all five classes). */
export class RetentionListDto {
  @ApiProperty({ type: RetentionItemDto, isArray: true })
  items!: RetentionItemDto[];
}

/** The PUT body for one data class. */
export class UpdateRetentionDto {
  @ApiProperty({ type: 'string', enum: ['DAYS', 'RETAIN'] })
  @IsIn(['DAYS', 'RETAIN'])
  mode!: 'DAYS' | 'RETAIN';

  @ApiProperty({
    type: 'number',
    required: false,
    description: 'Required when mode = DAYS; must be omitted/null when RETAIN.',
  })
  @ValidateIf((o: UpdateRetentionDto) => o.mode === 'DAYS')
  @IsInt()
  @Min(0)
  retentionDays?: number;
}
