import { Body, Controller, Get, Put, Req } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiParam, ApiTags } from '@nestjs/swagger';

import type { ActorRequest } from '../common/request-actor';
import { OrgScoped } from '../rbac/org-scoped.decorator';
import { RequirePermission } from '../rbac/require-permission.decorator';
import { SubscriptionViewDto } from './dto/billing-views.dto';
import { ChangePlanDto } from './dto/change-plan.dto';
import { requireAccountId } from './require-account';
import { SubscriptionService } from './subscription.service';

/**
 * T025 — the subscription surface (US1/US3; contracts/subscription.md). GET reads the
 * subscription (read-gated); PUT .../plan changes the plan (Owner-only, mutating +
 * privileged → MFA-gated). Foreign org → 404. The status is never client-settable.
 */
@ApiTags('billing')
@Controller('conferencing/orgs/:orgId/billing/subscription')
export class SubscriptionController {
  constructor(private readonly service: SubscriptionService) {}

  @OrgScoped()
  @RequirePermission('billing:read')
  @Get()
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Get the org subscription (status, period, trial, seats)' })
  @ApiOkResponse({ type: SubscriptionViewDto })
  async get(): Promise<SubscriptionViewDto> {
    return this.service.getSubscription();
  }

  @OrgScoped()
  @RequirePermission('billing:manage')
  @Put('plan')
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Change the org plan (audited, MFA-gated)' })
  @ApiOkResponse({ type: SubscriptionViewDto })
  async changePlan(
    @Req() request: ActorRequest,
    @Body() dto: ChangePlanDto,
  ): Promise<SubscriptionViewDto> {
    return this.service.changePlan(dto.planKey, requireAccountId(request));
  }
}
