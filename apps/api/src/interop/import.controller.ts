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
  CreateImportDto,
  ImportJobDto,
  ImportJobListDto,
} from './dto/import.dto.js';
import { InteropImportService } from './import.service.js';

function actorOf(req: ActorRequest): NonNullable<ActorRequest['actor']> {
  const actor = req.actor;
  if (actor === undefined) {
    throw new Error('actor missing on an @OrgScoped route — guard chain misconfigured');
  }
  return actor;
}

/**
 * Feature 039 (T016) — the admin IMPORT control plane (US2). `@OrgScoped` + TenantPrismaService +
 * `@RequirePermission`. Read = interop:read (Owner/Admin/Auditor; non-mutating); dry-run + apply =
 * interop:manage (Owner/Admin only, MFA-gated). A DRY-RUN writes NOTHING (per-row verdicts only,
 * FR-007); an APPLY is idempotent (re-applying the SAME CSV converges, SC-001). A non-permitted
 * caller → 403 (default-deny, FR-011); a foreign :orgId / a job outside this org → 404 (tenant
 * isolation). There is NO @Public surface.
 */
@ApiTags('interop')
@Controller('orgs/:orgId/interop/imports')
export class InteropImportController {
  constructor(private readonly imports: InteropImportService) {}

  @OrgScoped()
  @RequirePermission('interop:manage')
  @Post()
  @HttpCode(HttpStatus.CREATED)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Run an import dry-run (no writes) or an idempotent apply — interop:manage' })
  @ApiCreatedResponse({ type: ImportJobDto })
  async create(
    @Body() dto: CreateImportDto,
    @Req() req: ActorRequest,
  ): Promise<ImportJobDto> {
    return this.imports.createImport(actorOf(req), dto);
  }

  @OrgScoped()
  @RequirePermission('interop:read')
  @Get()
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'List import jobs — interop:read' })
  @ApiOkResponse({ type: ImportJobListDto })
  async list(): Promise<ImportJobListDto> {
    return this.imports.listImports();
  }

  @OrgScoped()
  @RequirePermission('interop:read')
  @Get(':jobId')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'jobId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Get an import job + its per-row outcome report — interop:read' })
  @ApiOkResponse({ type: ImportJobDto })
  async get(@Param('jobId') jobId: string): Promise<ImportJobDto> {
    return this.imports.getImport(jobId);
  }
}
