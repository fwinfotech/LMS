import type { GraphNode } from '@repo/graph-core';
import type { Pool } from '@repo/novaflow-database';

import type { Query } from './ast';
import type { QueryContext } from './context';
import { assertWithinVisitedCap, MAX_VISITED_NODES } from './cost-guard';
import { parse } from './parser';
import { plan, planMultiHop } from './planner';

interface NodeRow {
  id: string;
  workspace_id: string;
  type: string;
  properties: Record<string, unknown>;
  created_by: string | null;
  created: Date | string;
  updated: Date | string;
  deleted: Date | string | null;
}

const iso = (v: Date | string): string => (v instanceof Date ? v.toISOString() : new Date(v).toISOString());

const rowToNode = (r: NodeRow): GraphNode => ({
  id: r.id,
  workspaceId: r.workspace_id,
  type: r.type,
  properties: r.properties ?? {},
  createdBy: r.created_by ?? null,
  created: iso(r.created),
  updated: iso(r.updated),
  deleted: r.deleted ? iso(r.deleted) : null,
});

export interface NodesResult {
  kind: 'nodes';
  query: Query;
  nodes: GraphNode[];
}

export interface AggregateResult {
  kind: 'aggregate';
  query: Query;
  rows: Array<Record<string, unknown>>;
}

export type NovaqlResult = NodesResult | AggregateResult;

/**
 * Executes a NovaQL string against Postgres. Base filter/sort/limit/aggregate run as a single indexed
 * query (the `plan` path). Any traversal (`->edge->`, `<-edge<-`, recursive `*`, optional `depth(n)`)
 * is compiled (the `planMultiHop` path) into ONE recursive-CTE statement so cycle-safety,
 * de-duplication, workspace scoping, soft-delete exclusion, the depth/visited cost guard, and the
 * post-traversal aggregate are all enforced inside a single indexed query (046: replaces the former
 * per-hop in-app loop / N+1 round trips).
 */
export class NovaqlExecutor {
  constructor(private readonly pool: Pool) {}

  async run(workspaceId: string, source: string, ctx: QueryContext): Promise<NovaqlResult> {
    const query = parse(source);

    // No traversal → the original single-statement base path (unchanged behavior).
    if (query.traversals.length === 0) {
      const planned = plan(query, workspaceId, ctx);
      const { rows } = await this.pool.query(planned.sql, planned.params as unknown[]);
      if (planned.kind === 'aggregate') {
        return { kind: 'aggregate', query, rows: rows as Array<Record<string, unknown>> };
      }
      return { kind: 'nodes', query, nodes: (rows as NodeRow[]).map(rowToNode) };
    }

    // Multi-hop → one recursive-CTE statement. effectiveDepth (cost guard) may throw a typed
    // TraversalLimitError during planning for a bad/oversized depth — surfaced as a machine-readable
    // code, never a 500.
    const planned = planMultiHop(query, workspaceId, ctx);
    const { rows } = await this.pool.query(planned.sql, planned.params as unknown[]);

    if (planned.kind === 'aggregate') {
      return { kind: 'aggregate', query, rows: rows as Array<Record<string, unknown>> };
    }

    const nodeRows = rows as NodeRow[];
    // Re-check the visited cap: the SQL fetches at most MAX_VISITED_NODES + 1 rows, so hitting the
    // ceiling means the traversal overran and we raise the typed limit error rather than returning a
    // silently-truncated set (FR-009, SC-010).
    assertWithinVisitedCap(nodeRows.length > MAX_VISITED_NODES ? nodeRows.length : 0);
    return { kind: 'nodes', query, nodes: nodeRows.map(rowToNode) };
  }
}
