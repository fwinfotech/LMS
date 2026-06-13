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
import {
  OrgMeetingDefaultsDto,
  UpdateOrgMeetingDefaultsDto,
} from './dto/org-defaults.dto.js';
import { OrgDefaultsService } from './org-defaults.service.js';

/**
 * T019 — the org-defaults surface (US1; contracts/org-defaults.md). GET reads the
 * saved row (or the safe env baseline); PUT upserts it (mutating + privileged →
 * the guard's MFA gate applies) and audits the change in-tx. A foreign org is
 * NOT_FOUND by the tenant scope; a non-Owner/Admin is 403 (recorded).
 */
@ApiTags('admin')
@Controller('orgs/:orgId/admin/meeting-defaults')
export class OrgDefaultsController {
  constructor(private readonly service: OrgDefaultsService) {}

  @OrgScoped()
  @RequirePermission('org:settings:read')
  @Get()
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Get the org-wide meeting defaults (the bottom of precedence)' })
  @ApiOkResponse({ type: OrgMeetingDefaultsDto })
  async get(): Promise<OrgMeetingDefaultsDto> {
    return this.service.get();
  }

  @OrgScoped()
  @RequirePermission('org:settings:update')
  @Put()
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Upsert the org-wide meeting defaults (audited, MFA-gated)' })
  @ApiOkResponse({ type: OrgMeetingDefaultsDto })
  async update(
    @Req() request: ActorRequest,
    @Body() dto: UpdateOrgMeetingDefaultsDto,
  ): Promise<OrgMeetingDefaultsDto> {
    return this.service.update(dto, requireAccountId(request));
  }
}

/** The authenticated account id (a privileged write always has an ACCOUNT actor). */
function requireAccountId(request: ActorRequest): string {
  const accountId = request.actor?.accountId;
  if (accountId === undefined || accountId === null) {
    throw new Error('org-defaults PUT reached without an authenticated account');
  }
  return accountId;
}
