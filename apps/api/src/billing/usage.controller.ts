import { Controller, Get } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiParam, ApiTags } from '@nestjs/swagger';
import { OrgScoped } from '../rbac/org-scoped.decorator.js';
import { RequirePermission } from '../rbac/require-permission.decorator.js';
import { BillingUsageService } from './billing-usage.service.js';
import {
  CogsViewDto,
  DunningViewDto,
  MeteredUsageViewDto,
} from './dto/usage-views.dto.js';

/**
 * Feature 040 (T013) — the billing usage / COGS / dunning read surface (FR-005/FR-006). All three
 * are read-gated (billing:read — Owner/Admin/Auditor); a foreign org / unknown id → 404 by the
 * tenant scope. The class is named BillingUsageController to avoid the analytics/usage.controller
 * collision. Reads only — these are server-authoritative read-models (no mutate route). Reuses
 * billing:read — NO new permission.
 */
@ApiTags('billing')
@Controller('orgs/:orgId/billing')
export class BillingUsageController {
  constructor(private readonly service: BillingUsageService) {}

  @OrgScoped()
  @RequirePermission('billing:read')
  @Get('usage')
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Metered usage summed per meter/period (append-only facts)' })
  @ApiOkResponse({ type: MeteredUsageViewDto })
  async usage(): Promise<MeteredUsageViewDto> {
    return this.service.getUsage();
  }

  @OrgScoped()
  @RequirePermission('billing:read')
  @Get('cogs')
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Cost-of-goods-sold read-model (derived facts; facts-only)' })
  @ApiOkResponse({ type: CogsViewDto })
  async cogs(): Promise<CogsViewDto> {
    return this.service.getCogs();
  }

  @OrgScoped()
  @RequirePermission('billing:read')
  @Get('dunning')
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Failed-payment dunning schedules (server-authoritative)' })
  @ApiOkResponse({ type: DunningViewDto })
  async dunning(): Promise<DunningViewDto> {
    return this.service.getDunning();
  }
}
