import { Body, Controller, HttpCode, Inject, Post, UseFilters, UseGuards, VERSION_NEUTRAL } from '@nestjs/common';
import {
  envelope,
  NotFoundError,
  systemClock,
  UnauthorizedError,
  ValidationFailedError,
} from '@repo/novaflow-shared-kernel';
import { makeContext, type NovaqlExecutor, parse as parseNovaql } from '@repo/novaql';

import { CurrentPrincipal } from '../shared/current-principal.decorator';
import type { Principal } from '../shared/principal';
import { assertScope, canReadNode } from '../shared/workspace-authz';
import { WorkspaceExceptionFilter } from '../shared/workspace-exception.filter';
import { WorkspacePrincipalGuard } from '../shared/workspace-principal.guard';
import { NOVAQL_EXECUTOR } from '../workspace.tokens';
import { isSecurityNodeType } from './security-nodes';

/** True when any filter predicate references the me() call literal (045 T007). */
function queryUsesMe(query: { filters: Array<{ value: unknown }> }): boolean {
  const isMe = (v: unknown): boolean =>
    typeof v === 'object' &&
    v !== null &&
    (v as { kind?: string }).kind === 'call' &&
    (v as { name?: string }).name === 'me';
  return query.filters.some((f) => (Array.isArray(f.value) ? f.value.some(isMe) : isMe(f.value)));
}

/**
 * NovaQL query (PRD §6.2), ported from `routes.ts`. A malformed query is a typed VALIDATION_FAILED, never
 * a 500 (NEVER-500 invariant). Security node types are never queryable (CRITICAL-2). Per-row read
 * enforcement (045 T006): the planner returns raw rows; the principal sees only nodes it can read.
 */
@Controller({ version: VERSION_NEUTRAL })
@UseGuards(WorkspacePrincipalGuard)
@UseFilters(WorkspaceExceptionFilter)
export class QueryController {
  constructor(@Inject(NOVAQL_EXECUTOR) private readonly executor: NovaqlExecutor) {}

  @Post('v1/query')
  @HttpCode(200) // a query is a read; NovaFlow returns 200, not NestJS's POST-default 201
  async run(@CurrentPrincipal() p: Principal, @Body() body: { query?: string }) {
    assertScope(p, 'node:read');
    if (!body || typeof body.query !== 'string') {
      throw new ValidationFailedError('A query string is required', { field: 'query' });
    }
    const parsed = parseNovaql(body.query);
    if (!p.accountId && queryUsesMe(parsed)) {
      throw new UnauthorizedError('me() requires an authenticated principal');
    }
    if (isSecurityNodeType(parsed.type)) throw new NotFoundError('Node type not found');
    const ctx = makeContext(p.accountId, systemClock);
    const result = await this.executor.run(p.workspaceId, body.query, ctx);
    if (result.kind === 'nodes') {
      const visible = result.nodes.filter((n) =>
        canReadNode(p, { id: n.id, workspaceId: n.workspaceId, ownerId: n.createdBy }),
      );
      return envelope({ ...result, nodes: visible });
    }
    return envelope(result);
  }
}
