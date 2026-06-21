import {
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  NotFoundException,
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
import { OrgScoped } from '../rbac/org-scoped.decorator.js';
import { RequirePermission } from '../rbac/require-permission.decorator.js';
import { FilesAdminService } from './files-admin.service.js';
import {
  FileAccessLogDto,
  FileLibraryPageDto,
  type FileLifecycleStateDto,
} from './dto/files.dto.js';

/**
 * T061 — the admin file surface (Phase 11). `@OrgScoped` + `@RequirePermission('file:read')`
 * (the 008 recording-admin shape — Owner/Admin + Read-only Auditor). The guard binds
 * the request-scoped TenantPrismaService and enforces the permission: an auditor WRITE
 * elsewhere is blocked by the guard; here the reads are allowed per permitted
 * visibility. Reads are NOT audited (the 009/audit-read convention). A cross-org file
 * is NOT_FOUND (tenant isolation). There is NO admin grant/revoke route (FR-014).
 */
@ApiTags('files')
@Controller('orgs/:orgId/files')
export class FilesAdminController {
  constructor(private readonly admin: FilesAdminService) {}

  @OrgScoped()
  @RequirePermission('file:read')
  @Get()
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiQuery({ name: 'meetingId', required: false, type: 'string' })
  @ApiQuery({ name: 'status', required: false, type: 'string' })
  @ApiQuery({ name: 'cursor', required: false, type: 'string' })
  @ApiQuery({ name: 'limit', required: false, type: 'number' })
  @ApiOperation({ summary: 'List the org files (lifecycle facts + status) — file:read (FR-014)' })
  @ApiOkResponse({ type: FileLibraryPageDto })
  async list(
    @Query('meetingId') meetingId?: string,
    @Query('status') status?: string,
    @Query('cursor') cursor?: string,
    @Query('limit') limit?: string,
  ): Promise<FileLibraryPageDto> {
    return this.admin.listFiles({
      ...(meetingId !== undefined ? { meetingId } : {}),
      ...(status !== undefined ? { status: status as FileLifecycleStateDto } : {}),
      ...(cursor !== undefined ? { cursor } : {}),
      ...(limit !== undefined ? { limit: Number(limit) } : {}),
    });
  }

  @OrgScoped()
  @RequirePermission('file:read')
  @Get(':fileId/access-log')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'fileId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Read a file access log (version history + every file.* event) — file:read (FR-014)' })
  @ApiOkResponse({ type: FileAccessLogDto })
  async accessLog(@Param('fileId') fileId: string): Promise<FileAccessLogDto> {
    const log = await this.admin.getAccessLog({ fileId });
    if (log === null) throw new NotFoundException();
    return log;
  }
}
