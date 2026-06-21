import { Body, Controller, Get, Put, Req } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiParam, ApiTags } from '@nestjs/swagger';

import type { ActorRequest } from '../common/request-actor.js';
import { OrgScoped } from '../rbac/org-scoped.decorator.js';
import { RequirePermission } from '../rbac/require-permission.decorator.js';
import { GstProfileViewDto, SetGstProfileDto } from './dto/gst-invoicing.dto.js';
import { GstProfileService } from './gst-profile.service.js';

/**
 * Feature 024 (T010) — the per-org GST profile surface. GET reads the saved profile (or null);
 * PUT upserts it (mutating + privileged → the guard's MFA gate applies) and audits the change
 * in-tx (billing.gst_profile_set). Reuses billing:read / billing:manage — NO new permission. A
 * foreign org is NOT_FOUND by the tenant scope; a non-Owner is 403 (recorded).
 */
@ApiTags('billing')
@Controller('orgs/:orgId/billing/gst-profile')
export class GstProfileController {
  constructor(private readonly service: GstProfileService) {}

  @OrgScoped()
  @RequirePermission('billing:read')
  @Get()
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiOperation({
    summary: 'Get the org GST profile (supplier identity + place of supply) or null',
  })
  @ApiOkResponse({ type: GstProfileViewDto, isArray: false })
  async get(): Promise<GstProfileViewDto | null> {
    return this.service.get();
  }

  @OrgScoped()
  @RequirePermission('billing:manage')
  @Put()
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Set/replace the org GST profile (audited, MFA-gated)' })
  @ApiOkResponse({ type: GstProfileViewDto })
  async set(
    @Req() request: ActorRequest,
    @Body() dto: SetGstProfileDto,
  ): Promise<GstProfileViewDto> {
    return this.service.set(dto, requireAccountId(request));
  }
}

function requireAccountId(request: ActorRequest): string {
  const accountId = request.actor?.accountId;
  if (accountId === undefined || accountId === null) {
    throw new Error('GST profile PUT reached without an authenticated account');
  }
  return accountId;
}
