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
import type { ActorRequest, RequestActor } from '../common/request-actor.js';
import { OrgScoped } from '../rbac/org-scoped.decorator.js';
import { RequirePermission } from '../rbac/require-permission.decorator.js';
import { BreachService } from './breach.service.js';
import {
  BreachIncidentDetailDto,
  BreachIncidentListDto,
  CreateBreachIncidentDto,
  ListBreachIncidentsQueryDto,
} from './dto/breach-incident.dto.js';

/** The resolved actor on an @OrgScoped route (the guard chain guarantees it). */
function actorOf(req: ActorRequest): RequestActor {
  const actor = req.actor;
  if (actor === undefined) {
    throw new Error(
      'actor missing on an @OrgScoped route — guard chain misconfigured',
    );
  }
  return actor;
}

/** The org the PermissionsGuard resolved for this @OrgScoped request. */
function orgOf(req: ActorRequest): string {
  const orgId = req.organizationId;
  if (orgId === undefined) {
    throw new Error(
      'organizationId missing on an @OrgScoped route — guard chain misconfigured',
    );
  }
  return orgId;
}

/**
 * Feature 022 — the personal-data breach-notification admin plane (DPDP s.8(6);
 * `@OrgScoped` + `@RequirePermission`). The lifecycle (file → assess → notify → close) is
 * breach:manage (Owner/Admin, MFA-gated); the register/get reads are breach:read
 * (Owner/Admin/Auditor, non-mutating). A non-permitted caller → 403; a foreign :orgId/:id
 * → 404 (tenant isolation, indistinguishable from nonexistent).
 *
 * The BreachService is a SINGLETON (it drives the singleton notification dispatcher), so
 * the controller resolves organizationId + actor from the guard-populated request and
 * passes them explicitly — the service scopes every query by organizationId itself.
 */
@ApiTags('breach')
@Controller('orgs/:orgId')
export class BreachController {
  constructor(private readonly breach: BreachService) {}

  @OrgScoped()
  @RequirePermission('breach:manage')
  @Post('breach-incidents')
  @HttpCode(HttpStatus.CREATED)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'File a personal-data breach incident — breach:manage' })
  @ApiCreatedResponse({ type: BreachIncidentDetailDto })
  async create(
    @Body() dto: CreateBreachIncidentDto,
    @Req() req: ActorRequest,
  ): Promise<BreachIncidentDetailDto> {
    return this.breach.create(orgOf(req), actorOf(req), dto);
  }

  @OrgScoped()
  @RequirePermission('breach:read')
  @Get('breach-incidents')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiQuery({ name: 'status', required: false, type: 'string' })
  @ApiOperation({ summary: 'List the org breach-incident register — breach:read' })
  @ApiOkResponse({ type: BreachIncidentListDto })
  async list(
    @Query() query: ListBreachIncidentsQueryDto,
    @Req() req: ActorRequest,
  ): Promise<BreachIncidentListDto> {
    return this.breach.list(orgOf(req), query);
  }

  @OrgScoped()
  @RequirePermission('breach:read')
  @Get('breach-incidents/:id')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'id', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Get one breach incident + its evidence ledger — breach:read' })
  @ApiOkResponse({ type: BreachIncidentDetailDto })
  async get(
    @Param('id') id: string,
    @Req() req: ActorRequest,
  ): Promise<BreachIncidentDetailDto> {
    return this.breach.get(orgOf(req), id);
  }

  @OrgScoped()
  @RequirePermission('breach:manage')
  @Post('breach-incidents/:id/assess')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'id', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Derive + persist the affected-principal cohort — breach:manage' })
  @ApiOkResponse({ type: BreachIncidentDetailDto })
  async assess(
    @Param('id') id: string,
    @Req() req: ActorRequest,
  ): Promise<BreachIncidentDetailDto> {
    return this.breach.assess(orgOf(req), actorOf(req), id);
  }

  @OrgScoped()
  @RequirePermission('breach:manage')
  @Post('breach-incidents/:id/notify')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'id', type: 'string', format: 'uuid' })
  @ApiOperation({
    summary: 'Dispatch the Board + each principal notice (idempotent) — breach:manage',
  })
  @ApiOkResponse({ type: BreachIncidentDetailDto })
  async notify(
    @Param('id') id: string,
    @Req() req: ActorRequest,
  ): Promise<BreachIncidentDetailDto> {
    return this.breach.notify(orgOf(req), actorOf(req), id);
  }

  @OrgScoped()
  @RequirePermission('breach:manage')
  @Post('breach-incidents/:id/close')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'id', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Close a resolved breach incident — breach:manage' })
  @ApiOkResponse({ type: BreachIncidentDetailDto })
  async close(
    @Param('id') id: string,
    @Req() req: ActorRequest,
  ): Promise<BreachIncidentDetailDto> {
    return this.breach.close(orgOf(req), actorOf(req), id);
  }
}
