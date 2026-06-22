import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Ip,
  Param,
  Patch,
  Post,
  UseFilters,
  UseGuards,
  VERSION_NEUTRAL,
} from '@nestjs/common';
import type { AuthzService } from '@repo/authz';
import type { GraphService } from '@repo/graph-core';
import { type Pool,withTransaction } from '@repo/novaflow-database';
import { envelope, NotFoundError, ValidationFailedError } from '@repo/novaflow-shared-kernel';
import { validateTimeEntry } from '@repo/view-blocks';

import type { AuditPort } from '../shared/audit-port';
import { CurrentPrincipal } from '../shared/current-principal.decorator';
import type { Principal } from '../shared/principal';
import { assertScope, authorize, policyPrincipal } from '../shared/workspace-authz';
import { WorkspaceExceptionFilter } from '../shared/workspace-exception.filter';
import { WorkspacePrincipalGuard } from '../shared/workspace-principal.guard';
import { AUDIT_PORT, AUTHZ_SERVICE, GRAPH_SERVICE, NOVAFLOW_POOL } from '../workspace.tokens';
import { auditSummary } from './audit-summary';
import { isSecurityNodeType } from './security-nodes';

/**
 * Core graph node CRUD (PRD §6.1) + impact, ported from `routes.ts`. Each mutation runs the graph write
 * AND its append-only audit entry in ONE transaction (042 FR-008). Security-critical node types
 * (ApiKey/Invitation) are refused with a plain 404 on the generic surface (CRITICAL-2). Ownership-aware
 * authz (056) gates update/delete; the API-key scope gate always applies. Literal /v1/* paths.
 */
@Controller({ version: VERSION_NEUTRAL })
@UseGuards(WorkspacePrincipalGuard)
@UseFilters(WorkspaceExceptionFilter)
export class NodeController {
  constructor(
    @Inject(GRAPH_SERVICE) private readonly graph: GraphService,
    @Inject(AUTHZ_SERVICE) private readonly authz: AuthzService,
    @Inject(AUDIT_PORT) private readonly audit: AuditPort,
    @Inject(NOVAFLOW_POOL) private readonly pool: Pool,
  ) {}

  /** A security node is invisible on the generic surface — a plain 404 (never read/tamper/confirm). */
  private async assertNotSecurityNode(workspaceId: string, id: string): Promise<void> {
    const node = await this.graph.getNode(workspaceId, id); // throws NotFound if absent/cross-workspace
    if (isSecurityNodeType(node.type)) throw new NotFoundError(`Node ${id} not found`, { id });
  }

  @Post('v1/nodes')
  async create(
    @CurrentPrincipal() p: Principal,
    @Body() body: { type?: string; id?: string; properties?: Record<string, unknown> },
    @Ip() ip: string,
  ) {
    authorize(p, 'node:create');
    if (!body || typeof body.type !== 'string' || body.type.length === 0) {
      throw new ValidationFailedError('A node type is required', { field: 'type' });
    }
    if (body.type === 'TimeEntry') {
      const props = body.properties ?? {};
      validateTimeEntry({
        startedAt: typeof props['startedAt'] === 'string' ? props['startedAt'] : '',
        endedAt: typeof props['endedAt'] === 'string' ? props['endedAt'] : '',
        durationSeconds: typeof props['durationSeconds'] === 'number' ? props['durationSeconds'] : -1,
        ...(props['source'] === 'focus' || props['source'] === 'manual' ? { source: props['source'] } : {}),
      });
    }
    const node = await withTransaction(this.pool, async (client) => {
      const created = await this.graph.createNode(
        {
          workspaceId: p.workspaceId,
          type: body.type!,
          properties: body.properties ?? {},
          createdBy: p.accountId,
          ...(body.id ? { id: body.id } : {}),
        },
        client,
      );
      await this.audit.append(client, {
        workspaceId: p.workspaceId,
        actorId: p.accountId,
        action: 'node.created',
        target: created.id,
        payload: auditSummary.nodeCreated(created),
        ip,
      });
      return created;
    });
    return envelope(node);
  }

  @Get('v1/nodes/:id')
  async get(@CurrentPrincipal() p: Principal, @Param('id') id: string) {
    assertScope(p, 'node:read');
    await this.assertNotSecurityNode(p.workspaceId, id);
    return envelope(await this.graph.getNode(p.workspaceId, id));
  }

  @Patch('v1/nodes/:id')
  async update(
    @CurrentPrincipal() p: Principal,
    @Param('id') id: string,
    @Body() body: { properties?: Record<string, unknown> },
    @Ip() ip: string,
  ) {
    assertScope(p, 'node:update');
    await this.assertNotSecurityNode(p.workspaceId, id);
    if (!body || typeof body.properties !== 'object' || body.properties === null) {
      throw new ValidationFailedError('properties is required', { field: 'properties' });
    }
    const target = await this.graph.getNode(p.workspaceId, id);
    await this.authz.assertCanModify(policyPrincipal(p), target);
    const props = body.properties;
    const updated = await withTransaction(this.pool, async (client) => {
      const node = await this.graph.updateNode(p.workspaceId, id, props, client);
      await this.audit.append(client, {
        workspaceId: p.workspaceId,
        actorId: p.accountId,
        action: 'node.updated',
        target: node.id,
        payload: auditSummary.nodeUpdated(node, props),
        ip,
      });
      return node;
    });
    return envelope(updated);
  }

  @Delete('v1/nodes/:id')
  @HttpCode(204)
  async remove(@CurrentPrincipal() p: Principal, @Param('id') id: string, @Ip() ip: string): Promise<void> {
    assertScope(p, 'node:delete');
    await this.assertNotSecurityNode(p.workspaceId, id);
    const target = await this.graph.getNode(p.workspaceId, id);
    await this.authz.assertCanDelete(policyPrincipal(p), target);
    await withTransaction(this.pool, async (client) => {
      await this.graph.deleteNode(p.workspaceId, id, client);
      await this.audit.append(client, {
        workspaceId: p.workspaceId,
        actorId: p.accountId,
        action: 'node.deleted',
        target: id,
        payload: auditSummary.nodeDeleted(id),
        ip,
      });
    });
  }

  @Get('v1/nodes/:id/impact')
  async impact(@CurrentPrincipal() p: Principal, @Param('id') id: string) {
    assertScope(p, 'node:read');
    await this.assertNotSecurityNode(p.workspaceId, id);
    return envelope(await this.graph.impact(p.workspaceId, id));
  }
}
