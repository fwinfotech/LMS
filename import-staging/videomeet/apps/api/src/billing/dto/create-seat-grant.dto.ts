import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsInt,
  IsISO8601,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

/** T022 — POST /orgs/:orgId/billing/seats/grants body. */
export class CreateSeatGrantDto {
  @ApiProperty({ type: 'number', minimum: 1, example: 2 })
  @IsInt()
  @Min(1)
  @Max(100000)
  seats!: number;

  @ApiProperty({ type: 'string', format: 'date-time', example: '2026-09-13T00:00:00.000Z' })
  @IsISO8601()
  expiresAt!: string;

  @ApiPropertyOptional({ type: 'string', example: 'Summer intern cohort' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}
