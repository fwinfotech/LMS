import {
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  NotFoundException,
  Param,
  Post,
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
import { RecordingAdminService } from './recording-admin.service.js';
import { RecordingIntegrityService } from './recording-integrity.service.js';
import {
  RecordingAccessLogDto,
  RecordingLibraryPageDto,
  RecordingVerifyDto,
  type RecordingStatusDto,
} from './dto/recording.dto.js';

/**
 * T044/T054 — the admin recording surface (US4 verify, US6 library + access-log).
 * `@OrgScoped` + `@RequirePermission('recording:read')` (the 006 chat-export shape —
 * Owner/Admin + Read-only Auditor). The guard binds the request-scoped
 * TenantPrismaService and enforces the permission: an auditor WRITE elsewhere is
 * blocked by the guard; here the reads + the verify are allowed per permitted
 * visibility. Reads are NOT audited (the 009/audit-read convention); the verify
 * records its result. A cross-org recording is NOT_FOUND (tenant isolation).
 */
@ApiTags('recordings')
@Controller('orgs/:orgId/recordings')
export class RecordingAdminController {
  constructor(
    private readonly admin: RecordingAdminService,
    private readonly integrity: RecordingIntegrityService,
  ) {}

  @OrgScoped()
  @RequirePermission('recording:read')
  @Get()
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiQuery({ name: 'meetingId', required: false, type: 'string' })
  @ApiQuery({ name: 'status', required: false, type: 'string' })
  @ApiQuery({ name: 'cursor', required: false, type: 'string' })
  @ApiQuery({ name: 'limit', required: false, type: 'number' })
  @ApiOperation({ summary: 'List the org recordings (lifecycle facts + status) — recording:read (FR-014/US6)' })
  @ApiOkResponse({ type: RecordingLibraryPageDto })
  async list(
    @Query('meetingId') meetingId?: string,
    @Query('status') status?: string,
    @Query('cursor') cursor?: string,
    @Query('limit') limit?: string,
  ): Promise<RecordingLibraryPageDto> {
    return this.admin.listRecordings({
      ...(meetingId !== undefined ? { meetingId } : {}),
      ...(status !== undefined ? { status: status as RecordingStatusDto } : {}),
      ...(cursor !== undefined ? { cursor } : {}),
      ...(limit !== undefined ? { limit: Number(limit) } : {}),
    });
  }

  @OrgScoped()
  @RequirePermission('recording:read')
  @Get(':recordingId/access-log')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'recordingId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Read a recording access log (issuance + use) + custody trail — recording:read (US6)' })
  @ApiOkResponse({ type: RecordingAccessLogDto })
  async accessLog(
    @Param('recordingId') recordingId: string,
  ): Promise<RecordingAccessLogDto> {
    const log = await this.admin.getAccessLog({ recordingId });
    if (log === null) throw new NotFoundException();
    return log;
  }

  @OrgScoped()
  @RequirePermission('recording:read')
  @Post(':recordingId/verify')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'recordingId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Verify recording integrity (re-hash) — recording:read (FR-016/US4)' })
  @ApiOkResponse({ type: RecordingVerifyDto })
  async verify(
    @CurrentActor() actor: RequestActor,
    @Param('orgId') orgId: string,
    @Param('recordingId') recordingId: string,
  ): Promise<RecordingVerifyDto> {
    return this.integrity.verify({
      orgId,
      recordingId,
      actor: { actorType: 'ACCOUNT', actorAccountId: actor.accountId },
      correlationId: actor.correlationId,
    });
  }
}
