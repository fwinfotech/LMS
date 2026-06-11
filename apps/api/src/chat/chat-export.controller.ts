import { Controller, Get, HttpCode, HttpStatus, Param } from '@nestjs/common';
import {
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentActor } from '../common/decorators/current-actor.decorator.js';
import type { RequestActor } from '../common/request-actor.js';
import { OrgScoped } from '../rbac/org-scoped.decorator.js';
import { RequirePermission } from '../rbac/require-permission.decorator.js';
import { ChatExportService } from './chat-export.service.js';
import { ChatExportDto } from './dto/chat.dto.js';

/**
 * T065 — the compliance-export surface (US8). `@OrgScoped` +
 * `@RequirePermission('chat:export')` (the 004 staff-read shape — NOT `@Public()`).
 * The guard binds the request-scoped TenantPrismaService and enforces the
 * permission: a refusal is 403 PERMISSION_DENIED recorded by the guard's standard
 * `access.denied` event BEFORE the handler runs (the feature-001/002 convention —
 * no chat-specific denial code). A cross-org/no-chat meeting is NOT_FOUND.
 */
@ApiTags('session')
@Controller('orgs/:orgId/session')
export class ChatExportController {
  constructor(private readonly exportService: ChatExportService) {}

  @OrgScoped()
  @RequirePermission('chat:export')
  @Get(':meetingId/chat/export')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'meetingId', type: 'string', format: 'uuid' })
  @ApiQuery({ name: 'format', required: false, enum: ['json'] })
  @ApiOperation({ summary: 'Export a session chat as a compliance artifact — chat:export only (FR-022/FR-023)' })
  @ApiOkResponse({ type: ChatExportDto })
  async exportSession(
    @CurrentActor() actor: RequestActor,
    @Param('meetingId') meetingId: string,
  ): Promise<ChatExportDto> {
    return this.exportService.exportSession({
      actor,
      meetingId,
      correlationId: actor.correlationId,
    });
  }
}
