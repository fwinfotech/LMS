import { Controller, Get, Req } from '@nestjs/common';
import {
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import { resolveRedactionProfile } from '../audit/audit-profile.js';
import type { ActorRequest } from '../common/request-actor.js';
import { OrgScoped } from '../rbac/org-scoped.decorator.js';
import { RequirePermission } from '../rbac/require-permission.decorator.js';
import { DashboardService } from './dashboard.service.js';
import { DashboardDto } from './dto/dashboard.dto.js';

/**
 * T042 — the dashboard surface (US2; contracts/dashboard.md). A read-only, org-scoped
 * composition: counts + recent activity (the 009 explorer, rendered with the VIEWER's
 * redaction) + the health band + the checklist summary. `org:settings:read`. Foreign org
 * → 404; non-permitted → 403. Reads only (SC-008).
 */
@ApiTags('admin')
@Controller('orgs/:orgId/admin')
export class DashboardController {
  constructor(private readonly service: DashboardService) {}

  @OrgScoped()
  @RequirePermission('org:settings:read')
  @Get('dashboard')
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'The org dashboard (counts + recent activity + health + checklist summary)' })
  @ApiOkResponse({ type: DashboardDto })
  async get(@Req() request: ActorRequest): Promise<DashboardDto> {
    // The viewer's profile (the dashboard never forces support; an Auditor sees the
    // auditor profile, Owner/Admin the admin profile) — recent activity is redacted to it.
    return this.service.dashboard(resolveRedactionProfile(request, undefined));
  }
}
