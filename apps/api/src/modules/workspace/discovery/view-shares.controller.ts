import { randomBytes } from 'node:crypto';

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
  UseFilters,
  UseGuards,
  VERSION_NEUTRAL,
} from '@nestjs/common';
import type { AuthzService } from '@repo/authz';
import type { PgEdgeRepository } from '@repo/graph-core';
import { type Pool,withTransaction } from '@repo/novaflow-database';
import { envelope, ForbiddenError, NotFoundError, ValidationFailedError } from '@repo/novaflow-shared-kernel';

import type { AuditPort } from '../shared/audit-port';
import { CurrentPrincipal } from '../shared/current-principal.decorator';
import type { Principal } from '../shared/principal';
import { assertScope, authorize, policyPrincipal } from '../shared/workspace-authz';
import { WorkspaceExceptionFilter } from '../shared/workspace-exception.filter';
import { WorkspacePrincipalGuard } from '../shared/workspace-principal.guard';
import { AUDIT_PORT, AUTHZ_SERVICE, EDGE_REPO, NOVAFLOW_POOL } from '../workspace.tokens';
import { type ShareGrantOut, viewNodeToWire,ViewResolver } from './view-resolver';

/**
 * Saved-view sharing + member/owner resolution (045 US4), ported from `routes.ts`. Share/revoke are
 * owner-or-admin only (assertCanModify); a member share is an idempotent `shared_with` self-edge keyed on
 * the recipient, a link share is a durable view_shares token. Resolution is leak-proof (recomputed against
 * the sharer's read visibility on every open). The PUBLIC link route lives in PublicViewController.
 */
@Controller({ version: VERSION_NEUTRAL })
@UseGuards(WorkspacePrincipalGuard)
@UseFilters(WorkspaceExceptionFilter)
export class ViewSharesController {
  constructor(
    @Inject(NOVAFLOW_POOL) private readonly pool: Pool,
    @Inject(AUTHZ_SERVICE) private readonly authz: AuthzService,
    @Inject(EDGE_REPO) private readonly edges: PgEdgeRepository,
    @Inject(AUDIT_PORT) private readonly audit: AuditPort,
    @Inject(ViewResolver) private readonly views: ViewResolver,
  ) {}

  @Post('v1/views/:id/shares')
  async share(
    @CurrentPrincipal() p: Principal,
    @Param('id') id: string,
    @Body() body: { recipient?: string; link?: boolean },
    @Ip() ip: string,
  ) {
    authorize(p, 'edge:create');
    const view = await this.views.loadView(p.workspaceId, id);
    await this.authz.assertCanModify(policyPrincipal(p), view);

    if (body?.link) {
      const token = randomBytes(24).toString('base64url');
      const row = await this.pool.query<{ id: string }>(
        `INSERT INTO view_shares (view_id, workspace_id, token, created_by) VALUES ($1,$2,$3,$4) RETURNING id`,
        [id, p.workspaceId, token, p.accountId],
      );
      return envelope({ id: row.rows[0]!.id, viewId: id, kind: 'link', token } satisfies ShareGrantOut);
    }

    if (!body?.recipient) throw new ValidationFailedError('A member share requires a recipient', { id });
    const recipient = body.recipient;
    const edge = await withTransaction(this.pool, async (client) => {
      const existing = await client.query<{ id: string }>(
        `SELECT id FROM edges WHERE workspace_id=$1 AND from_id=$2 AND type='shared_with' AND properties->>'recipient'=$3 AND deleted IS NULL`,
        [p.workspaceId, id, recipient],
      );
      if (existing.rows[0]) return existing.rows[0];
      const created = await client.query<{ id: string }>(
        `INSERT INTO edges (workspace_id, from_id, to_id, type, properties) VALUES ($1,$2,$2,'shared_with',$3::jsonb) RETURNING id`,
        [p.workspaceId, id, JSON.stringify({ recipient })],
      );
      await this.audit.append(client, {
        workspaceId: p.workspaceId,
        actorId: p.accountId,
        action: 'view.shared',
        target: id,
        payload: { view: id, recipient },
        ip,
      });
      return created.rows[0]!;
    });
    return envelope({ id: edge.id, viewId: id, kind: 'member', recipient } satisfies ShareGrantOut);
  }

  @Delete('v1/views/:id/shares/:shareId')
  @HttpCode(204)
  async revoke(
    @CurrentPrincipal() p: Principal,
    @Param('id') id: string,
    @Param('shareId') shareId: string,
  ): Promise<void> {
    authorize(p, 'edge:create');
    const view = await this.views.loadView(p.workspaceId, id);
    await this.authz.assertCanModify(policyPrincipal(p), view);

    const link = await this.pool.query(
      `UPDATE view_shares SET revoked_at = now() WHERE id=$1 AND view_id=$2 AND workspace_id=$3 AND revoked_at IS NULL`,
      [shareId, id, p.workspaceId],
    );
    if ((link.rowCount ?? 0) > 0) return;

    const edge = await this.edges.findById(p.workspaceId, shareId);
    if (!edge || edge.type !== 'shared_with' || edge.from !== id) {
      throw new NotFoundError(`Share ${shareId} not found`, { id: shareId });
    }
    await this.pool.query(`UPDATE edges SET deleted = now() WHERE id=$1 AND workspace_id=$2 AND deleted IS NULL`, [
      shareId,
      p.workspaceId,
    ]);
  }

  @Get('v1/views/:id/resolve')
  async resolve(@CurrentPrincipal() p: Principal, @Param('id') id: string) {
    assertScope(p, 'node:read');
    const view = await this.views.loadView(p.workspaceId, id);
    const isOwner = view.createdBy != null && view.createdBy === p.accountId;
    if (!isOwner) {
      const grant = await this.pool.query(
        `SELECT 1 FROM edges WHERE workspace_id=$1 AND from_id=$2 AND type='shared_with' AND properties->>'recipient'=$3 AND deleted IS NULL`,
        [p.workspaceId, id, p.accountId],
      );
      if ((grant.rowCount ?? 0) === 0) throw new ForbiddenError('This view is not shared with you', { id });
    }
    const nodes = await this.views.resolveViewNodes(view);
    return envelope({ view: viewNodeToWire(view), nodes });
  }
}
