import { ApiProperty } from '@nestjs/swagger';
import { IsString, MaxLength, MinLength } from 'class-validator';

/** T022 — PUT /orgs/:orgId/billing/subscription/plan body. */
export class ChangePlanDto {
  @ApiProperty({ type: 'string', example: 'therapy_pro' })
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  planKey!: string;
}
