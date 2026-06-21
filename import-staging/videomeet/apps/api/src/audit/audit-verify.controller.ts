import { Controller, Get, Query } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiParam, ApiTags } from '@nestjs/swagger';
import { OrgScoped } from '../rbac/org-scoped.decorator.js';
import { RequirePermission } from '../rbac/require-permission.decorator.js';
import { TenantPrismaService } from '../rbac/tenant-prisma.service.js';
import { AuditChainService } from './audit-chain.service.js';
import {
  AuditChainVerificationResultDto,
  VerifyChainQueryDto,
} from './dto/audit-events.dto.js';

/**
 * Feature 009 US1 — chain verification (contracts/audit-verify.md). On-demand
 * proof that the org's audit chain has not been altered. A detected break is a
 * 200 RESULT (`intact: false` + the break point), NOT an HTTP error — the
 * integrity status is part of the evidence (FR-011). Tenant-scoped: only ever
 * reads the caller org's chain (one org's tamper never affects another's result).
 */
@ApiTags('audit')
@Controller('orgs/:orgId/audit')
export class AuditVerifyController {
  constructor(
    private readonly tenantPrisma: TenantPrismaService,
    private readonly chain: AuditChainService,
  ) {}

  @OrgScoped()
  @RequirePermission('audit:read')
  @Get('verify')
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Verify the org chain (200 intact, or 200 broken-at-N — the integrity status is the evidence)' })
  @ApiOkResponse({ type: AuditChainVerificationResultDto })
  async verify(
    @Query() query: VerifyChainQueryDto,
  ): Promise<AuditChainVerificationResultDto> {
    const orgId = this.tenantPrisma.organizationId;
    return this.chain.verify(orgId, {
      from: query.from !== undefined ? new Date(query.from) : undefined,
      to: query.to !== undefined ? new Date(query.to) : undefined,
    });
  }
}
