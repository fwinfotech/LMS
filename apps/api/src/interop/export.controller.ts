import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Req,
} from '@nestjs/common';
import {
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import type { ActorRequest } from '../common/request-actor.js';
import { OrgScoped } from '../rbac/org-scoped.decorator.js';
import { RequirePermission } from '../rbac/require-permission.decorator.js';
import {
  CreateExportDto,
  ExportArtifactDto,
  ExportJobDto,
  ExportJobListDto,
} from './dto/export.dto.js';
import { InteropExportService } from './export.service.js';

function actorOf(req: ActorRequest): NonNullable<ActorRequest['actor']> {
  const actor = req.actor;
  if (actor === undefined) {
    throw new Error('actor missing on an @OrgScoped route — guard chain misconfigured');
  }
  return actor;
}

/**
 * Feature 039 (T016) — the admin EXPORT control plane (US1). `@OrgScoped` + TenantPrismaService
 * + `@RequirePermission`. Read = interop:read (Owner/Admin/Auditor; non-mutating); request =
 * interop:manage (Owner/Admin only, MFA-gated — the integration:manage precedent). A non-permitted
 * caller → 403 (default-deny, FR-011); a foreign :orgId / a job outside this org → 404 (tenant
 * isolation, indistinguishable from nonexistent; FR-001). There is NO @Public surface.
 */
@ApiTags('interop')
@Controller('orgs/:orgId/interop/exports')
export class InteropExportController {
  constructor(private readonly exports: InteropExportService) {}

  @OrgScoped()
  @RequirePermission('interop:manage')
  @Post()
  @HttpCode(HttpStatus.CREATED)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Request a vertical export (FHIR / DMS / LMS) — interop:manage' })
  @ApiCreatedResponse({ type: ExportJobDto })
  async create(
    @Body() dto: CreateExportDto,
    @Req() req: ActorRequest,
  ): Promise<ExportJobDto> {
    return this.exports.createExport(actorOf(req), dto);
  }

  @OrgScoped()
  @RequirePermission('interop:read')
  @Get()
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'List export jobs — interop:read' })
  @ApiOkResponse({ type: ExportJobListDto })
  async list(): Promise<ExportJobListDto> {
    return this.exports.listExports();
  }

  @OrgScoped()
  @RequirePermission('interop:read')
  @Get(':jobId')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'jobId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Get an export job — interop:read' })
  @ApiOkResponse({ type: ExportJobDto })
  async get(@Param('jobId') jobId: string): Promise<ExportJobDto> {
    return this.exports.getExport(jobId);
  }

  @OrgScoped()
  @RequirePermission('interop:read')
  @Get(':jobId/artifact')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'jobId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Download a produced export artifact (decrypted, base64) — interop:read' })
  @ApiOkResponse({ type: ExportArtifactDto })
  async artifact(@Param('jobId') jobId: string): Promise<ExportArtifactDto> {
    return this.exports.downloadArtifact(jobId);
  }
}
