import { Inject, Injectable } from '@nestjs/common';
import type { GraphNode, GraphService } from '@repo/graph-core';
import { NotFoundError, systemClock, ValidationFailedError } from '@repo/novaflow-shared-kernel';
import { makeContext, type NovaqlExecutor } from '@repo/novaql';
import { type PolicyService, ShareScope } from '@repo/permissions';

import { GRAPH_SERVICE, NOVAQL_EXECUTOR, POLICY_SERVICE } from '../workspace.tokens';

/** Wire shape of a share grant returned by the share routes (045 US4). */
export interface ShareGrantOut {
  id: string;
  viewId: string;
  kind: 'member' | 'link';
  recipient?: string;
  token?: string;
}

/** Project a `View` node to the SavedView wire shape the client expects (045 US2/US4). */
export function viewNodeToWire(view: { id: string; properties: Record<string, unknown> }) {
  const props = view.properties ?? {};
  const renderRaw = props['render'];
  const render =
    renderRaw && typeof renderRaw === 'object'
      ? {
          renderer:
            typeof (renderRaw as { renderer?: unknown }).renderer === 'string'
              ? (renderRaw as { renderer: string }).renderer
              : 'table',
          options:
            (renderRaw as { options?: unknown }).options && typeof (renderRaw as { options?: unknown }).options === 'object'
              ? (renderRaw as { options: Record<string, string> }).options
              : {},
        }
      : { renderer: 'table', options: {} };
  return {
    id: view.id,
    name: typeof props['name'] === 'string' ? (props['name'] as string) : '(untitled view)',
    collection: typeof props['collection'] === 'string' ? (props['collection'] as string) : 'tasks',
    query: typeof props['query'] === 'string' ? (props['query'] as string) : 'tasks()',
    render,
  };
}

/**
 * Saved-view loading + leak-proof resolution (045 US4), shared by the authed and public view routes.
 * resolveViewNodes re-runs the View's stored query AS THE SHARER and recomputes ShareScope against the
 * sharer's CURRENT read visibility on every open (FR-024) — the recipient never sees a node the sharer
 * cannot read; a node revoked from the sharer drops on the next open. Workspace-isolated by construction.
 */
@Injectable()
export class ViewResolver {
  constructor(
    @Inject(GRAPH_SERVICE) private readonly graph: GraphService,
    @Inject(NOVAQL_EXECUTOR) private readonly executor: NovaqlExecutor,
    @Inject(POLICY_SERVICE) private readonly policy: PolicyService,
  ) {}

  /** Load a `View` node in the workspace; a typed 404 if absent/wrong-type/cross-workspace. */
  async loadView(workspaceId: string, id: string): Promise<GraphNode> {
    const node = await this.graph.getNode(workspaceId, id);
    if (node.type !== 'View') throw new NotFoundError(`View ${id} not found`, { id });
    return node;
  }

  /** Resolve a view's leak-proof node set: run its stored query as the sharer, then ShareScope-filter. */
  async resolveViewNodes(view: GraphNode): Promise<GraphNode[]> {
    const queryText = typeof view.properties['query'] === 'string' ? (view.properties['query'] as string) : null;
    if (!queryText) throw new ValidationFailedError('View has no stored query', { id: view.id });
    const sharer = { accountId: view.createdBy ?? '', workspaceId: view.workspaceId, role: 'member' as const };
    const ctx = makeContext(sharer.accountId, systemClock);
    const result = await this.executor.run(view.workspaceId, queryText, ctx);
    const matched = result.kind === 'nodes' ? result.nodes : [];
    const scope = ShareScope.forShare(
      sharer,
      this.policy,
      matched.map((n) => ({ id: n.id, workspaceId: n.workspaceId, ownerId: n.createdBy })),
    );
    return scope.filterVisible(matched);
  }
}
