import {
  Controller,
  Get,
  Header,
  Param,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiParam, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import type { ActorRequest } from '../common/request-actor.js';
import { OrgScoped } from '../rbac/org-scoped.decorator.js';
import { RequirePermission } from '../rbac/require-permission.decorator.js';
import { resolveRedactionProfile } from './audit-profile.js';
import { EvidencePackService } from './evidence-pack.service.js';
import {
  AuditViewQueryDto,
  EvidencePackResponseDto,
} from './dto/audit-events.dto.js';

/**
 * Feature 009 US7 — the one-click session evidence pack (contracts/evidence-pack.md).
 * A typed JSON attachment composed server-side at export time (NOT a
 * presigned-URL side channel, Article XIX). 200 even when verification.intact is
 * false (the status IS the evidence). Auditor-exportable read-only; tenant-scoped.
 */
@ApiTags('audit')
@Controller('orgs/:orgId/audit')
export class EvidencePackController {
  constructor(private readonly pack: EvidencePackService) {}

  @OrgScoped()
  @RequirePermission('audit:read')
  @Get('sessions/:sessionRef/evidence-pack')
  @Header('Content-Type', 'application/json')
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'sessionRef', type: 'string' })
  @ApiOperation({ summary: 'One-click session evidence pack (timeline + recording + seams + verification)' })
  @ApiOkResponse({ type: EvidencePackResponseDto })
  async get(
    @Req() request: ActorRequest,
    @Param('sessionRef') sessionRef: string,
    @Res({ passthrough: true }) res: Response,
    @Query() viewQuery: AuditViewQueryDto,
  ): Promise<EvidencePackResponseDto> {
    const result = await this.pack.compose(
      sessionRef,
      resolveRedactionProfile(request, viewQuery.view),
    );
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="evidence-pack-${sessionRef}.json"`,
    );
    return result;
  }
}
