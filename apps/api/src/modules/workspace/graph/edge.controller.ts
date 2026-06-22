import {
  Body,
  Controller,
  Get,
  Inject,
  Ip,
  Post,
  Query,
  UseFilters,
  UseGuards,
  VERSION_NEUTRAL,
} from '@nestjs/common';
import { type GraphService, isReservedEdgeType } from '@repo/graph-core';
import { type Pool,withTransaction } from '@repo/novaflow-database';
import { envelope, ForbiddenError, ValidationFailedError } from '@repo/novaflow-shared-kernel';

import type { AuditPort } from '../shared/audit-port';
import { CurrentPrincipal } from '../shared/current-principal.decorator';
import type { Principal } from '../shared/principal';
import { authorize } from '../shared/workspace-authz';
import { WorkspaceExceptionFilter } from '../shared/workspace-exception.filter';
import { WorkspacePrincipalGuard } from '../shared/workspace-principal.guard';
import { AUDIT_PORT, GRAPH_SERVICE, NOVAFLOW_POOL } from '../workspace.tokens';
import { auditSummary } from './audit-summary';

/**
 * Graph edge create/list (PRD §6.1), ported from `routes.ts`. CRITICAL-1: the generic edge surface
 * refuses RESERVED authorization edge types (e.g. `granted_access`) with a typed FORBIDDEN — those may
 * only be created via the dedicated grant route's no-escalation gate (no self-grant back-door). Create
 * runs the link + audit atomically (042 FR-008).
 */
@Controller({ version: VERSION_NEUTRAL })
@UseGuards(WorkspacePrincipalGuard)
@UseFilters(WorkspaceExceptionFilter)
export class EdgeController {
  constructor(
    @Inject(GRAPH_SERVICE) private readonly graph: GraphService,
    @Inject(AUDIT_PORT) private readonly audit: AuditPort,
    @Inject(NOVAFLOW_POOL) private readonly pool: Pool,
  ) {}

  @Post('v1/edges')
  async create(
    @CurrentPrincipal() p: Principal,
    @Body() body: { from?: string; to?: string; type?: string; properties?: Record<string, unknown> },
    @Ip() ip: string,
  ) {
    authorize(p, 'edge:create');
    if (!body || !body.from || !body.to || !body.type) {
      throw new ValidationFailedError('from, to and type are required', {});
    }
    if (isReservedEdgeType(body.type)) {
      throw new ForbiddenError(
        `Edge type '${body.type}' may not be created through the generic edge surface; use the dedicated grant route`,
        { type: body.type },
      );
    }
    const from = body.from;
    const to = body.to;
    const type = body.type;
    const edge = await withTransaction(this.pool, async (client) => {
      const created = await this.graph.linkNodes(
        { workspaceId: p.workspaceId, from, to, type, properties: body.properties ?? {} },
        client,
      );
      await this.audit.append(client, {
        workspaceId: p.workspaceId,
        actorId: p.accountId,
        action: 'edge.created',
        target: created.id,
        payload: auditSummary.edgeCreated(created),
        ip,
      });
      return created;
    });
    return envelope(edge);
  }

  @Get('v1/edges')
  async list(@CurrentPrincipal() p: Principal, @Query('type') type?: string) {
    authorize(p, 'edge:read');
    if (!type) throw new ValidationFailedError('An edge type is required', { field: 'type' });
    return envelope(await this.graph.edgesByType(p.workspaceId, type));
  }
}
