import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Ip,
  Param,
  Post,
  Query,
  UseFilters,
  UseGuards,
  VERSION_NEUTRAL,
} from '@nestjs/common';
import {
  type AuthzService,
  grantRefToEdgeInput,
  isPermissionLevel,
  type PermissionLevel,
} from '@repo/authz';
import type { GraphService, PgEdgeRepository } from '@repo/graph-core';
import { type Pool,withTransaction } from '@repo/novaflow-database';
import { envelope, ForbiddenError, NotFoundError, ValidationFailedError } from '@repo/novaflow-shared-kernel';
import { atLeast } from '@repo/permissions';

import type { AuditPort } from '../shared/audit-port';
import { CurrentPrincipal } from '../shared/current-principal.decorator';
import type { Principal } from '../shared/principal';
import { assertScope, authorize, policyPrincipal } from '../shared/workspace-authz';
import { WorkspaceExceptionFilter } from '../shared/workspace-exception.filter';
import { WorkspacePrincipalGuard } from '../shared/workspace-principal.guard';
import { AUDIT_PORT, AUTHZ_SERVICE, EDGE_REPO, GRAPH_SERVICE, NOVAFLOW_POOL } from '../workspace.tokens';
import { isSecurityNodeType } from './security-nodes';

/**
 * Fine-grained authorization — grant edges + effective-permission preview (056), ported from `routes.ts`.
 * The DEDICATED grant path that the generic edge surface (CRITICAL-1) refuses: every create runs the
 * no-escalation gate (a grantor may only confer a level they themselves hold, FR-012/SC-007) before the
 * grant+audit transaction. Revoke is a soft-delete (Art. V). Listing grants / previewing another principal
 * requires admin (FR-024). All refusals are typed envelopes, never a 500 (FR-026).
 */
@Controller({ version: VERSION_NEUTRAL })
@UseGuards(WorkspacePrincipalGuard)
@UseFilters(WorkspaceExceptionFilter)
export class GrantController {
  constructor(
    @Inject(GRAPH_SERVICE) private readonly graph: GraphService,
    @Inject(AUTHZ_SERVICE) private readonly authz: AuthzService,
    @Inject(EDGE_REPO) private readonly edges: PgEdgeRepository,
    @Inject(AUDIT_PORT) private readonly audit: AuditPort,
    @Inject(NOVAFLOW_POOL) private readonly pool: Pool,
  ) {}

  private async assertNotSecurityNode(workspaceId: string, id: string): Promise<void> {
    const node = await this.graph.getNode(workspaceId, id);
    if (isSecurityNodeType(node.type)) throw new NotFoundError(`Node ${id} not found`, { id });
  }

  @Post('v1/nodes/:id/grants')
  async create(
    @CurrentPrincipal() p: Principal,
    @Param('id') id: string,
    @Body() body: { subject?: string; level?: string; edgeId?: string },
    @Ip() ip: string,
  ) {
    authorize(p, 'node:grant');
    if (!body || !body.subject || !isPermissionLevel(body.level)) {
      throw new ValidationFailedError('A subject and a valid permission level are required', { level: body.level });
    }
    const subject = body.subject;
    const level: PermissionLevel = body.level;
    await this.assertNotSecurityNode(p.workspaceId, id);
    const target = await this.graph.getNode(p.workspaceId, id);
    await this.authz.assertCanGrant(policyPrincipal(p), target, level, body.edgeId ? { targetEdgeId: body.edgeId } : {});
    const edgeInput = grantRefToEdgeInput({
      workspaceId: p.workspaceId,
      subjectId: subject,
      targetId: id,
      level,
      grantor: p.accountId,
      ...(body.edgeId ? { targetEdgeId: body.edgeId } : {}),
    });
    const grant = await withTransaction(this.pool, async (client) => {
      const created = await this.graph.createGrant(
        { workspaceId: p.workspaceId, subjectId: subject, targetId: id, properties: edgeInput.properties ?? {} },
        client,
      );
      await this.audit.append(client, {
        workspaceId: p.workspaceId,
        actorId: p.accountId,
        action: 'grant.created',
        target: created.id,
        payload: { subject, node: id, level, grantor: p.accountId },
        ip,
      });
      return created;
    });
    return envelope(grant);
  }

  @Delete('v1/nodes/:id/grants/:grantId')
  @HttpCode(204)
  async revoke(
    @CurrentPrincipal() p: Principal,
    @Param('id') id: string,
    @Param('grantId') grantId: string,
    @Ip() ip: string,
  ): Promise<void> {
    authorize(p, 'node:grant');
    await this.assertNotSecurityNode(p.workspaceId, id);
    const target = await this.graph.getNode(p.workspaceId, id);
    const edge = await this.edges.findById(p.workspaceId, grantId);
    if (!edge || edge.type !== 'granted_access' || edge.to !== id) {
      throw new NotFoundError(`Grant ${grantId} not found`, { id: grantId });
    }
    const isGrantor = edge.properties?.['grantor'] === p.accountId;
    if (!isGrantor) {
      const { level } = await this.authz.effectivePermission(policyPrincipal(p), target);
      if (level !== 'admin') throw new ForbiddenError('You may not revoke this grant', { role: p.role, grant: grantId });
    }
    await withTransaction(this.pool, async (client) => {
      await this.graph.revokeGrant(p.workspaceId, grantId);
      await this.audit.append(client, {
        workspaceId: p.workspaceId,
        actorId: p.accountId,
        action: 'grant.revoked',
        target: grantId,
        payload: { node: id, subject: edge.from, revokedBy: p.accountId },
        ip,
      });
    });
  }

  @Get('v1/nodes/:id/grants')
  async list(@CurrentPrincipal() p: Principal, @Param('id') id: string) {
    assertScope(p, 'node:read');
    await this.assertNotSecurityNode(p.workspaceId, id);
    const target = await this.graph.getNode(p.workspaceId, id);
    const { level } = await this.authz.effectivePermission(policyPrincipal(p), target);
    if (level !== 'admin') {
      throw new ForbiddenError('You may not list grants on this resource', { role: p.role, node: id });
    }
    return envelope(await this.graph.listGrants(p.workspaceId, id));
  }

  @Get('v1/nodes/:id/effective-permission')
  async effectivePermission(
    @CurrentPrincipal() p: Principal,
    @Param('id') id: string,
    @Query('subject') subject?: string,
  ) {
    assertScope(p, 'node:read');
    await this.assertNotSecurityNode(p.workspaceId, id);
    const target = await this.graph.getNode(p.workspaceId, id);
    const subjectId = subject ?? p.accountId;
    if (subjectId !== p.accountId && !atLeast(p.role, 'org_admin')) {
      throw new ForbiddenError('You may only preview your own effective permission', { role: p.role, subject: subjectId });
    }
    const subjectPrincipal =
      subjectId === p.accountId
        ? policyPrincipal(p)
        : { accountId: subjectId, workspaceId: p.workspaceId, role: 'member' as const };
    return envelope(await this.authz.explain(subjectPrincipal, target));
  }
}
