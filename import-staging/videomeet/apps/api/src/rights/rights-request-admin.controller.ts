import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import {
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';
import type { ActorRequest } from '../common/request-actor.js';
import { OrgScoped } from '../rbac/org-scoped.decorator.js';
import { RequirePermission } from '../rbac/require-permission.decorator.js';
import { RightsRequestService } from './rights-request.service.js';
import {
  CreateRightsRequestDto,
  ListRightsRequestsQueryDto,
  RejectRightsRequestDto,
  RightsRequestDetailDto,
  RightsRequestListDto,
} from './dto/rights-request.dto.js';

function actorOf(req: ActorRequest): NonNullable<ActorRequest['actor']> {
  const actor = req.actor;
  if (actor === undefined) {
    throw new Error(
      'actor missing on an @OrgScoped route — guard chain misconfigured',
    );
  }
  return actor;
}

/**
 * Feature 021 — the data-principal rights admin plane (`@OrgScoped` +
 * `TenantPrismaService` + `@RequirePermission`). Reuses the 012 consent permission set
 * (NO new RBAC permission): read = consent:read (Owner/Admin/Auditor, non-mutating);
 * lifecycle writes = consent:manage (Owner/Admin, MFA-gated). Intake, identity
 * verification, fulfilment, rejection, register list, single get. A non-permitted
 * caller → 403; a foreign :orgId/:id → 404 (tenant isolation, indistinguishable from
 * nonexistent).
 */
@ApiTags('rights')
@Controller('orgs/:orgId')
export class RightsRequestAdminController {
  constructor(private readonly rights: RightsRequestService) {}

  @OrgScoped()
  @RequirePermission('consent:manage')
  @Post('rights-requests')
  @HttpCode(HttpStatus.CREATED)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Record a data-principal rights request — consent:manage' })
  @ApiCreatedResponse({ type: RightsRequestDetailDto })
  async create(
    @Body() dto: CreateRightsRequestDto,
    @Req() req: ActorRequest,
  ): Promise<RightsRequestDetailDto> {
    return this.rights.create(actorOf(req), dto);
  }

  @OrgScoped()
  @RequirePermission('consent:read')
  @Get('rights-requests')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiQuery({ name: 'status', required: false, type: 'string' })
  @ApiQuery({ name: 'requestType', required: false, type: 'string' })
  @ApiQuery({ name: 'subjectKey', required: false, type: 'string' })
  @ApiOperation({ summary: 'List the org rights-request register — consent:read' })
  @ApiOkResponse({ type: RightsRequestListDto })
  async list(
    @Query() query: ListRightsRequestsQueryDto,
  ): Promise<RightsRequestListDto> {
    return this.rights.list(query);
  }

  @OrgScoped()
  @RequirePermission('consent:read')
  @Get('rights-requests/:id')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'id', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Get one rights request + its transition ledger — consent:read' })
  @ApiOkResponse({ type: RightsRequestDetailDto })
  async get(@Param('id') id: string): Promise<RightsRequestDetailDto> {
    return this.rights.get(id);
  }

  @OrgScoped()
  @RequirePermission('consent:manage')
  @Post('rights-requests/:id/verify-identity')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'id', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Verify the data principal’s identity — consent:manage' })
  @ApiOkResponse({ type: RightsRequestDetailDto })
  async verifyIdentity(
    @Param('id') id: string,
    @Req() req: ActorRequest,
  ): Promise<RightsRequestDetailDto> {
    return this.rights.verifyIdentity(actorOf(req), id);
  }

  @OrgScoped()
  @RequirePermission('consent:manage')
  @Post('rights-requests/:id/fulfil')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'id', type: 'string', format: 'uuid' })
  @ApiOperation({
    summary: 'Fulfil a verified request (ERASURE runs the 020 orchestrator) — consent:manage',
  })
  @ApiOkResponse({ type: RightsRequestDetailDto })
  async fulfil(
    @Param('id') id: string,
    @Req() req: ActorRequest,
  ): Promise<RightsRequestDetailDto> {
    return this.rights.fulfil(actorOf(req), id);
  }

  @OrgScoped()
  @RequirePermission('consent:manage')
  @Post('rights-requests/:id/reject')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'id', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Reject a non-terminal request (PII-free reason) — consent:manage' })
  @ApiOkResponse({ type: RightsRequestDetailDto })
  async reject(
    @Param('id') id: string,
    @Body() dto: RejectRightsRequestDto,
    @Req() req: ActorRequest,
  ): Promise<RightsRequestDetailDto> {
    return this.rights.reject(actorOf(req), id, dto.reason);
  }
}
