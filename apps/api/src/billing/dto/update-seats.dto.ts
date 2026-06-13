import { ApiProperty } from '@nestjs/swagger';
import { IsInt, Max, Min } from 'class-validator';

/** T022 — PUT /orgs/:orgId/billing/seats body. */
export class UpdateSeatsDto {
  @ApiProperty({ type: 'number', minimum: 1, example: 8 })
  @IsInt()
  @Min(1)
  @Max(100000)
  seats!: number;
}
