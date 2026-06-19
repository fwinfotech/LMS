import { Body, Controller, Delete, HttpCode, Param, Post, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { IsUUID } from 'class-validator';

import { type Principal } from '../../auth/application/policy.service';
import { CurrentUser } from '../../auth/presentation/current-user.decorator';
import { JwtAuthGuard } from '../../auth/presentation/jwt-auth.guard';
import { EntitlementGrantService } from '../application/entitlement-grant.service';

class AssignSeatDto {
  @IsUUID() learnerId!: string;
}

/**
 * Seat administration (039 P4). Admin-only (gated in the application layer via
 * `PolicyService.canManageMembers`). Assign creates a `seat` entitlement (idempotent — a retry returns the
 * existing grant, no second `EntitlementGranted`); revoke releases the seat and revokes its entitlement,
 * suspending the learner's enrollment when no other live source covers the course. Tenant comes from the
 * authenticated principal. OpenAPI tag `entitlements`.
 */
@ApiTags('entitlements')
@Controller({ path: 'entitlements/seats', version: '1' })
@UseGuards(JwtAuthGuard)
export class EntitlementSeatController {
  constructor(private readonly grants: EntitlementGrantService) {}

  @Post(':courseId/assign')
  @HttpCode(201)
  assign(
    @CurrentUser() user: Principal,
    @Param('courseId') courseId: string,
    @Body() dto: AssignSeatDto,
  ) {
    return this.grants.assignSeat(user, courseId, dto.learnerId);
  }

  @Delete(':seatGrantId')
  @HttpCode(204)
  async revoke(
    @CurrentUser() user: Principal,
    @Param('seatGrantId') seatGrantId: string,
  ): Promise<void> {
    await this.grants.revokeSeat(user, seatGrantId);
  }
}
