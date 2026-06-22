import { Controller, Get, Inject, Query, UseFilters, VERSION_NEUTRAL } from '@nestjs/common';
import type { GraphService } from '@repo/graph-core';
import type { Pool } from '@repo/novaflow-database';
import { envelope, NotFoundError, ValidationFailedError } from '@repo/novaflow-shared-kernel';

import { WorkspaceExceptionFilter } from '../shared/workspace-exception.filter';
import { GRAPH_SERVICE, NOVAFLOW_POOL } from '../workspace.tokens';
import { viewNodeToWire,ViewResolver } from './view-resolver';

/**
 * PUBLIC read-only link share (045 US4), ported from `routes.ts`. INTENTIONALLY has NO WorkspacePrincipalGuard:
 * the token (not a logged-in principal) grants read visibility; the workspace comes from the token row, never
 * the caller (a W2 caller cannot reach a W1 view, FR-025). A revoked token denies access (FR-027). Mutation
 * through a link is impossible — there is no token-keyed write route. The exception filter still applies.
 */
@Controller({ version: VERSION_NEUTRAL })
@UseFilters(WorkspaceExceptionFilter)
export class PublicViewController {
  constructor(
    @Inject(NOVAFLOW_POOL) private readonly pool: Pool,
    @Inject(GRAPH_SERVICE) private readonly graph: GraphService,
    @Inject(ViewResolver) private readonly views: ViewResolver,
  ) {}

  @Get('v1/views/resolve')
  async resolveByToken(@Query('token') token?: string) {
    if (!token) throw new ValidationFailedError('A share token is required', { field: 'token' });
    const share = await this.pool.query<{ view_id: string; workspace_id: string }>(
      `SELECT view_id, workspace_id FROM view_shares WHERE token=$1 AND revoked_at IS NULL`,
      [token],
    );
    const row = share.rows[0];
    if (!row) throw new NotFoundError('Share link not found or revoked');
    const view = await this.graph.getNode(row.workspace_id, row.view_id);
    if (view.type !== 'View') throw new NotFoundError('Share link not found or revoked');
    const nodes = await this.views.resolveViewNodes(view);
    return envelope({ view: viewNodeToWire(view), nodes });
  }
}
