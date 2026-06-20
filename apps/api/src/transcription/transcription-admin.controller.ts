import {
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Query,
} from '@nestjs/common';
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
import { TranscriptionAdminService } from './transcription-admin.service.js';
import {
  TranscriptionContentDto,
  TranscriptionLibraryPageDto,
} from './dto/transcription.dto.js';

/**
 * Feature 033 — the admin AI-transcription read surface (US4). `@OrgScoped` +
 * `@RequirePermission('consent:read')` — admin transcript read REUSES consent:read (no new RBAC
 * permission; the 029/031 precedent). The guard binds the request-scoped TenantPrismaService and
 * enforces the permission: a cross-org transcript is NOT_FOUND (tenant isolation). The LIST read
 * is NOT audited; the CONTENT reads ARE (default-deny + transcription.transcript_accessed /
 * access_denied, FR-005).
 */
@ApiTags('transcription')
@Controller('orgs/:orgId/transcriptions')
export class TranscriptionAdminController {
  constructor(private readonly admin: TranscriptionAdminService) {}

  @OrgScoped()
  @RequirePermission('consent:read')
  @Get()
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiQuery({ name: 'meetingId', required: false, type: 'string' })
  @ApiQuery({ name: 'limit', required: false, type: 'number' })
  @ApiOperation({ summary: 'List the org AI-transcriptions (facts + status) — consent:read (US4)' })
  @ApiOkResponse({ type: TranscriptionLibraryPageDto })
  async list(
    @Query('meetingId') meetingId?: string,
    @Query('limit') limit?: string,
  ): Promise<TranscriptionLibraryPageDto> {
    return this.admin.listTranscriptions({
      ...(meetingId !== undefined ? { meetingId } : {}),
      ...(limit !== undefined ? { limit: Number(limit) } : {}),
    });
  }

  @OrgScoped()
  @RequirePermission('consent:read')
  @Get(':transcriptionSessionId/transcript')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'transcriptionSessionId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Read a stored transcript (decrypted) — consent:read, default-deny + audited (US4)' })
  @ApiOkResponse({ type: TranscriptionContentDto })
  async transcript(
    @CurrentActor() actor: RequestActor,
    @Param('transcriptionSessionId') transcriptionSessionId: string,
  ): Promise<TranscriptionContentDto> {
    return this.admin.readTranscript(transcriptionSessionId, {
      accountId: actor.accountId,
      correlationId: actor.correlationId,
    });
  }

  @OrgScoped()
  @RequirePermission('consent:read')
  @Get('summaries/:summaryId')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'summaryId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Read a stored summary (decrypted) — consent:read, default-deny + audited (US4)' })
  @ApiOkResponse({ type: TranscriptionContentDto })
  async summary(
    @CurrentActor() actor: RequestActor,
    @Param('summaryId') summaryId: string,
  ): Promise<TranscriptionContentDto> {
    return this.admin.readSummary(summaryId, {
      accountId: actor.accountId,
      correlationId: actor.correlationId,
    });
  }
}
