import { Body, Controller, Get, Param, Put, Req } from '@nestjs/common';
import {
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import type { ActorRequest } from '../common/request-actor.js';
import { OrgScoped } from '../rbac/org-scoped.decorator.js';
import { RequirePermission } from '../rbac/require-permission.decorator.js';
import { UpdateAddOnDto } from './dto/update-add-on.dto.js';
import { AddOnItemDto, AddOnsListDto } from './dto/billing-views.dto.js';
import { AddOnsService } from './add-ons.service.js';
import { requireAccountId } from './require-account.js';

/**
 * T054 — the add-ons surface (US6; contracts/add-ons.md). GET reads (read-gated); PUT
 * enables/disables one add-on (Owner-only, mutating + privileged → MFA-gated). Unknown
 * add-on / foreign org → 404.
 */
@ApiTags('billing')
@Controller('orgs/:orgId/billing/add-ons')
export class AddOnsController {
  constructor(private readonly service: AddOnsService) {}

  @OrgScoped()
  @RequirePermission('billing:read')
  @Get()
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Get the add-on catalog with the org enablement state' })
  @ApiOkResponse({ type: AddOnsListDto })
  async get(): Promise<AddOnsListDto> {
    return this.service.getAddOns();
  }

  @OrgScoped()
  @RequirePermission('billing:manage')
  @Put(':addOnKey')
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'addOnKey', type: 'string' })
  @ApiOperation({ summary: 'Enable or disable one add-on (audited, MFA-gated)' })
  @ApiOkResponse({ type: AddOnItemDto })
  async set(
    @Req() request: ActorRequest,
    @Param('addOnKey') addOnKey: string,
    @Body() dto: UpdateAddOnDto,
  ): Promise<AddOnItemDto> {
    return this.service.setAddOn(addOnKey, dto.status, requireAccountId(request));
  }
}
