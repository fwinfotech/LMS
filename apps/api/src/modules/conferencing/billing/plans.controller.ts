import { Controller, Get } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';

import { RequirePermission } from '../rbac/require-permission.decorator';
import { PlanCatalogDto } from './dto/billing-views.dto';
import { PlansService } from './plans.service';

/**
 * T054 — the platform plan/add-on catalog (US6; contracts/plans.md). Authenticated but
 * NOT @OrgScoped (the same for every org); read-gated to billing:read. Exposes the quote
 * inputs (plans + add-ons + entitlements + pricing). No token → 401.
 */
@ApiTags('billing')
@Controller('conferencing/billing/plans')
export class PlansController {
  constructor(private readonly service: PlansService) {}

  @RequirePermission('billing:read')
  @Get()
  @ApiOperation({ summary: 'Get the active plan + add-on catalog (quote inputs)' })
  @ApiOkResponse({ type: PlanCatalogDto })
  async getCatalog(): Promise<PlanCatalogDto> {
    return this.service.getCatalog();
  }
}
