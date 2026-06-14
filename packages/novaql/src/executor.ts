import type { Pool } from '@novaflow/database';
import { type GraphNode, PgEdgeRepository, PgNodeRepository } from '@novaflow/graph-core';

import type { Query, Traversal } from './ast';
import type { QueryContext } from './context';
import { parse } from './parser';
import { plan } from './planner';

interface NodeRow {
  id: string;
  workspace_id: string;
  type: string;
  properties: Record<string, unknown>;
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
 * Executes a NovaQL string against Postgres. Base filter/sort/limit/aggregate run as a single
 * indexed query; traversals (`->edge->`) are resolved one hop at a time via graph-core repos
 * (multi-hop recursive planning is a noted follow-up).
 */
export class NovaqlExecutor {
  private readonly nodes: PgNodeRepository;
  private readonly edges: PgEdgeRepository;

  constructor(private readonly pool: Pool) {
    this.nodes = new PgNodeRepository(pool);
    this.edges = new PgEdgeRepository(pool);
  }

  async run(workspaceId: string, source: string, ctx: QueryContext): Promise<NovaqlResult> {
    const query = parse(source);
    const planned = plan(query, workspaceId, ctx);
    const { rows } = await this.pool.query(planned.sql, planned.params as unknown[]);

    if (planned.kind === 'aggregate') {
      return { kind: 'aggregate', query, rows: rows as Array<Record<string, unknown>> };
    }

    let nodes = (rows as NodeRow[]).map(rowToNode);
    for (const traversal of query.traversals) {
      nodes = await this.traverse(workspaceId, nodes, traversal);
    }
    return { kind: 'nodes', query, nodes };
  }

  private async traverse(
    workspaceId: string,
    nodes: GraphNode[],
    traversal: Traversal,
  ): Promise<GraphNode[]> {
    const result = new Map<string, GraphNode>();
    for (const node of nodes) {
      const edges = await this.edges.outgoing(workspaceId, node.id, traversal.edgeType);
      for (const edge of edges) {
        const target = await this.nodes.findById(workspaceId, edge.to);
        if (target && (!traversal.targetType || target.type === traversal.targetType)) {
          result.set(target.id, target);
        }
      }
    }
    return [...result.values()];
  }
}
