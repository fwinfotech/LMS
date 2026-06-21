import { Controller, Get } from '@nestjs/common';
import {
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import { OrgScoped } from '../rbac/org-scoped.decorator.js';
import { RequirePermission } from '../rbac/require-permission.decorator.js';
import { ComplianceService } from './compliance.service.js';
import { ComplianceDto } from './dto/compliance.dto.js';

/**
 * T047 — the compliance-readiness surface (US6; contracts/dashboard.md). The full health
 * score + checklist, server-computed from existing signals, each check PASS/ATTENTION
 * with an explanation + remediation link, default-deny on "compliant". `compliance:read`
 * (Owner/Admin/Auditor). Foreign org → 404; non-permitted → 403. Reads only.
 */
@ApiTags('admin')
@Controller('orgs/:orgId/admin')
export class ComplianceController {
  constructor(private readonly service: ComplianceService) {}

  @OrgScoped()
  @RequirePermission('compliance:read')
  @Get('compliance')
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Org health score + compliance-readiness checklist' })
  @ApiOkResponse({ type: ComplianceDto })
  async get(): Promise<ComplianceDto> {
    return this.service.compute();
  }
}
