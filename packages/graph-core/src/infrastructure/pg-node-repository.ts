import type { Pool, Queryable } from '@repo/novaflow-database';

import type { NodeRepository } from '../domain/ports';
import type { CreateNodeInput, GraphNode, ID, NodeQuery, Properties } from '../domain/types';
import { NODE_COLUMNS, type NodeRow, rowToNode } from './rows';

export class PgNodeRepository implements NodeRepository {
  constructor(private readonly pool: Pool) {}

  /** Run on the supplied transaction executor when present, else the pool (042 FR-008 atomic seam). */
  private db(executor?: Queryable): Queryable {
    return executor ?? this.pool;
  }

  async create(
    input: CreateNodeInput & { id: ID; properties: Properties },
    executor?: Queryable,
  ): Promise<GraphNode> {
    const { rows } = await this.db(executor).query<NodeRow>(
      `INSERT INTO nodes (id, workspace_id, type, properties, created_by)
       VALUES ($1, $2, $3, $4::jsonb, $5)
       RETURNING ${NODE_COLUMNS}`,
      [input.id, input.workspaceId, input.type, JSON.stringify(input.properties), input.createdBy ?? null],
    );
    return rowToNode(rows[0]!);
  }

  async findById(workspaceId: ID, id: ID): Promise<GraphNode | null> {
    const { rows } = await this.pool.query<NodeRow>(
      `SELECT ${NODE_COLUMNS} FROM nodes
       WHERE workspace_id = $1 AND id = $2 AND deleted IS NULL`,
      [workspaceId, id],
    );
    return rows[0] ? rowToNode(rows[0]) : null;
  }

  async update(
    workspaceId: ID,
    id: ID,
    properties: Properties,
    executor?: Queryable,
  ): Promise<GraphNode | null> {
    const { rows } = await this.db(executor).query<NodeRow>(
      `UPDATE nodes SET properties = $3::jsonb, updated = now()
       WHERE workspace_id = $1 AND id = $2 AND deleted IS NULL
       RETURNING ${NODE_COLUMNS}`,
      [workspaceId, id, JSON.stringify(properties)],
    );
    return rows[0] ? rowToNode(rows[0]) : null;
  }

  async softDelete(workspaceId: ID, id: ID, executor?: Queryable): Promise<boolean> {
    const { rowCount } = await this.db(executor).query(
      `UPDATE nodes SET deleted = now()
       WHERE workspace_id = $1 AND id = $2 AND deleted IS NULL`,
      [workspaceId, id],
    );
    return (rowCount ?? 0) > 0;
  }

  async query(workspaceId: ID, query: NodeQuery): Promise<GraphNode[]> {
    const clauses = ['workspace_id = $1', 'deleted IS NULL'];
    const params: unknown[] = [workspaceId];

    if (query.type) {
      params.push(query.type);
      clauses.push(`type = $${params.length}`);
    }
    for (const [key, value] of Object.entries(query.propertyEquals ?? {})) {
      params.push(key);
      const keyParam = params.length;
      params.push(String(value));
      clauses.push(`properties->>$${keyParam} = $${params.length}`);
    }

    let sql = `SELECT ${NODE_COLUMNS} FROM nodes WHERE ${clauses.join(' AND ')} ORDER BY created ASC, id ASC`;
    if (query.limit !== undefined) {
      params.push(query.limit);
      sql += ` LIMIT $${params.length}`;
    }
    if (query.offset !== undefined) {
      params.push(query.offset);
      sql += ` OFFSET $${params.length}`;
    }

    const { rows } = await this.pool.query<NodeRow>(sql, params);
    return rows.map(rowToNode);
  }
}
