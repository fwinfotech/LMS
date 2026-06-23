import {
  Body,
  Controller,
  createParamDecorator,
  Delete,
  type ExecutionContext,
  Get,
  Header,
  HttpCode,
  Inject,
  Param,
  Patch,
  Post,
  Put,
  UseFilters,
  UseGuards,
  VERSION_NEUTRAL,
} from '@nestjs/common';
import { AuditService } from '@repo/audit';
import type { Pool } from '@repo/novaflow-database';
import {
  type ScimAuditSink,
  type ScimGroup,
  ScimGroupService,
  type ScimUser,
  ScimUserService,
} from '@repo/scim';

import { NOVAFLOW_POOL, SCIM_AUDIT_SERVICE } from '../workspace.tokens';
import { ScimAuthGuard, ScimExceptionFilter, type WithScimPrincipal } from './scim.filter';
import { PgScimStore } from './scim-pg';
import type { ScimPrincipal } from './scim-principal';

/** The SCIM principal set on the request by ScimAuthGuard. */
const ScimP = createParamDecorator((_data: unknown, ctx: ExecutionContext): ScimPrincipal => {
  return ctx.switchToHttp().getRequest<WithScimPrincipal>().scimPrincipal!;
});

const SCIM_JSON = 'application/scim+json';

/**
 * SCIM 2.0 routes (057 US2), ported from `routes-scim.ts`. Authenticated by the per-connection bearer token
 * (ScimAuthGuard → ScimPrincipal, NOT a member session); every op is scoped to the token's single workspace
 * (Art. II). Errors use the SCIM error schema via ScimExceptionFilter (not the envelope) — never a 500 for a
 * well-formed-but-rejected request. Every provisioning event is audited with the connection as actor, through
 * the RAW @repo/audit AuditService (single-arg append).
 */
@Controller({ version: VERSION_NEUTRAL })
@UseGuards(ScimAuthGuard)
@UseFilters(ScimExceptionFilter)
export class ScimController {
  constructor(
    @Inject(NOVAFLOW_POOL) private readonly pool: Pool,
    @Inject(SCIM_AUDIT_SERVICE) private readonly audit: AuditService,
  ) {}

  private sink(p: ScimPrincipal): ScimAuditSink {
    return {
      record: async (event) => {
        await this.audit.append({
          workspaceId: p.workspaceId,
          actorId: p.connectionId,
          action: event.action,
          target: event.target,
          ...(event.payload ? { payload: event.payload } : {}),
        });
      },
    };
  }

  private userSvc(p: ScimPrincipal): ScimUserService {
    return new ScimUserService(new PgScimStore(p.workspaceId, this.pool), this.sink(p), p.defaultRole);
  }

  private groupSvc(p: ScimPrincipal): ScimGroupService {
    return new ScimGroupService(new PgScimStore(p.workspaceId, this.pool), this.sink(p));
  }

  // --- Users ---
  @Post('v1/scim/v2/Users')
  @HttpCode(201)
  @Header('Content-Type', SCIM_JSON)
  createUser(@ScimP() p: ScimPrincipal, @Body() body: ScimUser) {
    return this.userSvc(p).create(body);
  }

  @Get('v1/scim/v2/Users/:id')
  @Header('Content-Type', SCIM_JSON)
  getUser(@ScimP() p: ScimPrincipal, @Param('id') id: string) {
    return this.userSvc(p).get(id);
  }

  @Put('v1/scim/v2/Users/:id')
  @Header('Content-Type', SCIM_JSON)
  replaceUser(@ScimP() p: ScimPrincipal, @Param('id') id: string, @Body() body: ScimUser) {
    return this.userSvc(p).replace(id, body);
  }

  @Patch('v1/scim/v2/Users/:id')
  @Header('Content-Type', SCIM_JSON)
  patchUser(@ScimP() p: ScimPrincipal, @Param('id') id: string, @Body() body: unknown) {
    return this.userSvc(p).patch(id, body);
  }

  @Delete('v1/scim/v2/Users/:id')
  @HttpCode(204)
  async removeUser(@ScimP() p: ScimPrincipal, @Param('id') id: string): Promise<void> {
    await this.userSvc(p).remove(id);
  }

  // --- Groups ---
  @Post('v1/scim/v2/Groups')
  @HttpCode(201)
  @Header('Content-Type', SCIM_JSON)
  createGroup(@ScimP() p: ScimPrincipal, @Body() body: ScimGroup) {
    return this.groupSvc(p).create(body);
  }

  @Get('v1/scim/v2/Groups/:id')
  @Header('Content-Type', SCIM_JSON)
  getGroup(@ScimP() p: ScimPrincipal, @Param('id') id: string) {
    return this.groupSvc(p).get(id);
  }

  @Patch('v1/scim/v2/Groups/:id')
  @Header('Content-Type', SCIM_JSON)
  patchGroup(@ScimP() p: ScimPrincipal, @Param('id') id: string, @Body() body: unknown) {
    return this.groupSvc(p).patch(id, body);
  }

  @Delete('v1/scim/v2/Groups/:id')
  @HttpCode(204)
  async removeGroup(@ScimP() p: ScimPrincipal, @Param('id') id: string): Promise<void> {
    await this.groupSvc(p).remove(id);
  }
}
