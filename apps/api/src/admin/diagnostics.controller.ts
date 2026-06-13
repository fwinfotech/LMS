import { Controller, Get, Param, Query } from '@nestjs/common';
import {
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import { SessionTimelineResponseDto } from '../audit/dto/audit-events.dto.js';
import { OrgScoped } from '../rbac/org-scoped.decorator.js';
import { RequirePermission } from '../rbac/require-permission.decorator.js';
import { DiagnosticsService } from './diagnostics.service.js';
import {
  DiagnosticsTimelineQueryDto,
  OperationalHealthDto,
} from './dto/diagnostics.dto.js';

/**
 * T038 — the support-diagnostics surface (US3; contracts/diagnostics.md). ONLY `@Get`
 * handlers (the read-only structural guarantee — no write route exists under
 * /diagnostics/**, FR-016). `diagnostics:read` (Owner/Admin/Auditor). The SUPPORT
 * redaction profile is FORCED server-side, so the timeline never returns bodies/files/
 * media regardless of the caller's role. Foreign org/session → 404; a role lacking
 * `diagnostics:read` → 403 (recorded).
 */
@ApiTags('admin')
@Controller('orgs/:orgId/admin/diagnostics')
export class DiagnosticsController {
  constructor(private readonly service: DiagnosticsService) {}

  @OrgScoped()
  @RequirePermission('diagnostics:read')
  @Get('health')
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Operational health (no content, no secrets)' })
  @ApiOkResponse({ type: OperationalHealthDto })
  async health(): Promise<OperationalHealthDto> {
    return this.service.health();
  }

  @OrgScoped()
  @RequirePermission('diagnostics:read')
  @Get('sessions/:sessionRef/timeline')
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'sessionRef', type: 'string' })
  @ApiOperation({ summary: 'A session timeline, SUPPORT-redacted (no bodies/files/media)' })
  @ApiOkResponse({ type: SessionTimelineResponseDto })
  async timeline(
    @Param('sessionRef') sessionRef: string,
    @Query() query: DiagnosticsTimelineQueryDto,
  ): Promise<SessionTimelineResponseDto> {
    return this.service.timeline(sessionRef, {
      limit: query.limit,
      cursor: query.cursor,
    });
  }
}
