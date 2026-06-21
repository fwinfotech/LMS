import { Controller, Get } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiParam, ApiTags } from '@nestjs/swagger';

import { OrgScoped } from '../rbac/org-scoped.decorator.js';
import { RequirePermission } from '../rbac/require-permission.decorator.js';
import { TenantPrismaService } from '../rbac/tenant-prisma.service.js';
import { EntitlementsViewDto } from './dto/billing-views.dto.js';
import { EntitlementService } from './entitlement.service.js';

/**
 * T034 — the resolved-entitlements read (US2; contracts/entitlements.md). Returns the
 * org's resolved `{ status, seatAllowance, limits, features }`. Read-gated; foreign org
 * → 404. The same computation the four plan-limit adapters consume in-process.
 */
@ApiTags('billing')
@Controller('orgs/:orgId/billing/entitlements')
export class EntitlementsController {
  constructor(
    private readonly entitlements: EntitlementService,
    private readonly tenantPrisma: TenantPrismaService,
  ) {}

  @OrgScoped()
  @RequirePermission('billing:read')
  @Get()
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Get the resolved org entitlements (limits + feature gates)' })
  @ApiOkResponse({ type: EntitlementsViewDto })
  async get(): Promise<EntitlementsViewDto> {
    const resolved = await this.entitlements.resolve(this.tenantPrisma.organizationId);
    return {
      status: resolved.status,
      seatAllowance: resolved.seatAllowance,
      limits: {
        maxDurationMinutes: resolved.limits.maxDurationMinutes,
        maxConcurrentActiveMeetings: resolved.limits.maxConcurrentActiveMeetings,
        maxRoomParticipants: resolved.limits.maxRoomParticipants,
        maxMediaParticipants: resolved.limits.maxMediaParticipants,
        fileMaxSizeBytes: resolved.limits.fileMaxSizeBytes,
        fileAllowedMimeTypes:
          resolved.limits.fileAllowedMimeTypes === null
            ? null
            : [...resolved.limits.fileAllowedMimeTypes],
        maxSeats: resolved.limits.maxSeats,
      },
      features: [...resolved.features],
    };
  }
}
