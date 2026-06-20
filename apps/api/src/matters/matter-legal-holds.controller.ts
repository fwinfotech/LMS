import { Body, Controller, HttpCode, Param, Post, Req } from '@nestjs/common';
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
  BulkLegalHoldResultDto,
  BulkPlaceLegalHoldDto,
} from './dto/matter.dto.js';
import { MatterLegalHoldService } from './matter-legal-hold.service.js';

/**
 * Feature 036 (T015) — the matter-scoped bulk legal-hold surface (US4). POST places a hold across
 * every linked SESSION/FILE scope by REUSING the 014 LegalHoldsService (matter:manage; mutating +
 * privileged → MFA). Idempotent; each per-scope hold + the bulk action are audited. Foreign org/
 * matter → 404; non-Owner/Admin → 403 (recorded).
 */
@ApiTags('matters')
@Controller('orgs/:orgId/matters/:id/legal-hold')
export class MatterLegalHoldsController {
  constructor(private readonly service: MatterLegalHoldService) {}

  @OrgScoped()
  @RequirePermission('matter:manage')
  @Post()
  @HttpCode(200)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'id', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Bulk-place a legal hold across a matter (idempotent, audited, MFA-gated)' })
  @ApiOkResponse({ type: BulkLegalHoldResultDto })
  async bulkPlace(
    @Req() request: ActorRequest,
    @Param('id') id: string,
    @Body() dto: BulkPlaceLegalHoldDto,
  ): Promise<BulkLegalHoldResultDto> {
    return this.service.bulkPlace(id, dto, requireAccountId(request));
  }
}

function requireAccountId(request: ActorRequest): string {
  const accountId = request.actor?.accountId;
  if (accountId === undefined || accountId === null) {
    throw new Error('matter legal-hold write reached without an authenticated account');
  }
  return accountId;
}
