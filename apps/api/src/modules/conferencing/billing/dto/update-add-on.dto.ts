import { ApiProperty } from '@nestjs/swagger';
import { IsIn } from 'class-validator';

export const ADD_ON_STATUSES = ['ENABLED', 'DISABLED'] as const;
export type AddOnStatusValue = (typeof ADD_ON_STATUSES)[number];

/** T052 — PUT /orgs/:orgId/billing/add-ons/:addOnKey body. */
export class UpdateAddOnDto {
  @ApiProperty({ enum: ADD_ON_STATUSES, example: 'ENABLED' })
  @IsIn(ADD_ON_STATUSES)
  status!: AddOnStatusValue;
}
