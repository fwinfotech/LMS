import { Body, Controller, Get, Put, Req } from '@nestjs/common';
import {
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import type { ActorRequest } from '../common/request-actor.js';
import { OrgScoped } from '../rbac/org-scoped.decorator.js';
import { RequirePermission } from '../rbac/require-permission.decorator.js';
import { ChannelPolicyAdminService } from './channel-policy-admin.service.js';
import {
  ChannelPolicyDto,
  UpdateChannelPolicyDto,
} from './dto/channel-policy.dto.js';

/**
 * Feature 025 — the per-org channel-policy admin surface. GET on `notification:read`;
 * PUT on `notification:manage` (mutating + privileged → MFA-gated) — REUSES the 016
 * permissions, NO new RBAC permission. `@OrgScoped()` → another org is NOT_FOUND.
 */
@ApiTags('notifications')
@Controller('orgs/:orgId/notifications/channel-policy')
export class ChannelPolicyController {
  constructor(private readonly service: ChannelPolicyAdminService) {}

  @OrgScoped()
  @RequirePermission('notification:read')
  @Get()
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Get the org channel policy (kind → channels; absent kind ⇒ EMAIL-only)' })
  @ApiOkResponse({ type: ChannelPolicyDto })
  async get(): Promise<ChannelPolicyDto> {
    return this.service.get();
  }

  @OrgScoped()
  @RequirePermission('notification:manage')
  @Put()
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Set the org channel policy (MFA-gated)' })
  @ApiOkResponse({ type: ChannelPolicyDto })
  async update(
    @Req() request: ActorRequest,
    @Body() dto: UpdateChannelPolicyDto,
  ): Promise<ChannelPolicyDto> {
    return this.service.update(dto, requireAccountId(request));
  }
}

function requireAccountId(request: ActorRequest): string {
  const accountId = request.actor?.accountId;
  if (accountId === undefined || accountId === null) {
    throw new Error('channel-policy PUT reached without an authenticated account');
  }
  return accountId;
}
