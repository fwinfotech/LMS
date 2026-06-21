import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsString, MaxLength, MinLength } from 'class-validator';

// --- Usage (metered) read views ---------------------------------------------

export class MeteredUsageRowDto {
  @ApiProperty({ type: 'string', example: 'SFU_PARTICIPANT_MINUTES' })
  meter!: string;

  @ApiProperty({ type: 'string', example: '2026-06' })
  periodKey!: string;

  /** The summed metered quantity in the meter's micro-unit (decimal string — BigInt). */
  @ApiProperty({ type: 'string', example: '1200' })
  quantityMicro!: string;
}

export class MeteredUsageViewDto {
  @ApiProperty({ type: MeteredUsageRowDto, isArray: true })
  items!: MeteredUsageRowDto[];
}

// --- COGS read views --------------------------------------------------------

export class CogsFactDto {
  @ApiProperty({ type: 'string', format: 'date', example: '2026-06-01' })
  bucketDate!: string;

  @ApiProperty({ type: 'string', example: 'RECORDING_GB_STORED' })
  meter!: string;

  @ApiProperty({ type: 'string', example: '5000000' })
  quantityMicro!: string;

  @ApiProperty({ type: 'number', example: 1000 })
  costMinor!: number;
}

export class CogsViewDto {
  @ApiProperty({ type: 'string', example: 'INR' })
  currency!: string;

  @ApiProperty({ type: CogsFactDto, isArray: true })
  items!: CogsFactDto[];

  @ApiProperty({ type: 'number', example: 12345 })
  totalCostMinor!: number;
}

// --- Dunning read views -----------------------------------------------------

export class DunningScheduleDto {
  @ApiProperty({ type: 'string' })
  id!: string;

  @ApiProperty({ type: 'string', example: 'RETRYING' })
  status!: string;

  @ApiProperty({ type: 'number', example: 1 })
  attempt!: number;

  @ApiProperty({ type: 'number', example: 4 })
  maxAttempts!: number;

  @ApiProperty({ type: 'string', format: 'date-time' })
  nextAttemptAt!: string;

  @ApiProperty({ type: 'string', format: 'date-time' })
  openedAt!: string;

  @ApiPropertyOptional({ type: 'string', format: 'date-time', nullable: true })
  resolvedAt!: string | null;
}

export class DunningViewDto {
  @ApiProperty({ type: DunningScheduleDto, isArray: true })
  items!: DunningScheduleDto[];
}

// --- Coupon views -----------------------------------------------------------

export class CouponCatalogItemDto {
  @ApiProperty({ type: 'string', example: 'WELCOME10' })
  code!: string;

  @ApiPropertyOptional({ type: 'string', nullable: true })
  description!: string | null;

  @ApiProperty({ type: 'string', example: 'PERCENT' })
  discountType!: string;

  @ApiProperty({ type: 'number', example: 10 })
  discountValue!: number;

  @ApiPropertyOptional({ type: 'string', nullable: true, example: 'INR' })
  currency!: string | null;
}

export class CouponCatalogDto {
  @ApiProperty({ type: CouponCatalogItemDto, isArray: true })
  items!: CouponCatalogItemDto[];
}

export class CouponRedemptionDto {
  @ApiProperty({ type: 'string' })
  id!: string;

  @ApiProperty({ type: 'string', example: 'WELCOME10' })
  code!: string;

  @ApiProperty({ type: 'string', format: 'date-time' })
  redeemedAt!: string;
}

export class CouponRedemptionListDto {
  @ApiProperty({ type: CouponRedemptionDto, isArray: true })
  items!: CouponRedemptionDto[];
}

/** POST /coupons/redeem body — the coupon code to redeem (idempotent per org). */
export class RedeemCouponDto {
  @ApiProperty({ type: 'string', example: 'WELCOME10' })
  @IsString()
  @MinLength(1)
  @MaxLength(64)
  code!: string;
}
