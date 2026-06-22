import type { Pool, Queryable } from '@repo/novaflow-database';
import { isUuid } from '@repo/novaflow-shared-kernel';

import type { EdgeRepository } from '../domain/ports';
import type { CreateEdgeInput, GraphEdge, ID, Properties } from '../domain/types';
import { EDGE_COLUMNS, type EdgeRow, rowToEdge } from './rows';

export class PgEdgeRepository implements EdgeRepository {
  constructor(private readonly pool: Pool) {}

  async create(
    input: CreateEdgeInput & { id: ID; properties: Properties },
    executor?: Queryable,
  ): Promise<GraphEdge> {
    // Run on the supplied transaction executor when present, else the pool (042 FR-008 atomic seam).
    const { rows } = await (executor ?? this.pool).query<EdgeRow>(
      `INSERT INTO edges (id, workspace_id, from_id, to_id, type, properties)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb)
       RETURNING ${EDGE_COLUMNS}`,
      [input.id, input.workspaceId, input.from, input.to, input.type, JSON.stringify(input.properties)],
    );
    return rowToEdge(rows[0]!);
  }

  async findById(workspaceId: ID, id: ID): Promise<GraphEdge | null> {
    // from_id/to_id/id are uuid columns. A non-uuid id (e.g. the dev-header principal stand-in used by
    // the authz engine's membership/grant traversal) can never match a row and would 500 on the uuid
    // cast — short-circuit to "no match" so the read degrades gracefully (Art. IX, never a 500). (056)
    if (!isUuid(id)) return null;
    const { rows } = await this.pool.query<EdgeRow>(
      `SELECT ${EDGE_COLUMNS} FROM edges WHERE workspace_id = $1 AND id = $2 AND deleted IS NULL`,
      [workspaceId, id],
    );
    return rows[0] ? rowToEdge(rows[0]) : null;
  }

  async outgoing(workspaceId: ID, from: ID, type?: string): Promise<GraphEdge[]> {
    if (!isUuid(from)) return []; // non-uuid endpoint ⇒ no edges (see findById, 056)
    const params: unknown[] = [workspaceId, from];
    let sql = `SELECT ${EDGE_COLUMNS} FROM edges
               WHERE workspace_id = $1 AND from_id = $2 AND deleted IS NULL`;
    if (type) {
      params.push(type);
      sql += ` AND type = $3`;
    }
    const { rows } = await this.pool.query<EdgeRow>(sql, params);
    return rows.map(rowToEdge);
  }

  async incoming(workspaceId: ID, to: ID, type?: string): Promise<GraphEdge[]> {
    if (!isUuid(to)) return []; // non-uuid endpoint ⇒ no edges (see findById, 056)
    const params: unknown[] = [workspaceId, to];
    let sql = `SELECT ${EDGE_COLUMNS} FROM edges
               WHERE workspace_id = $1 AND to_id = $2 AND deleted IS NULL`;
    if (type) {
      params.push(type);
      sql += ` AND type = $3`;
    }
    const { rows } = await this.pool.query<EdgeRow>(sql, params);
    return rows.map(rowToEdge);
  }

  async byType(workspaceId: ID, type: string): Promise<GraphEdge[]> {
    const { rows } = await this.pool.query<EdgeRow>(
      `SELECT ${EDGE_COLUMNS} FROM edges
       WHERE workspace_id = $1 AND type = $2 AND deleted IS NULL`,
      [workspaceId, type],
    );
    return rows.map(rowToEdge);
  }

  async softDelete(workspaceId: ID, id: ID): Promise<boolean> {
    const { rowCount } = await this.pool.query(
      `UPDATE edges SET deleted = now() WHERE workspace_id = $1 AND id = $2 AND deleted IS NULL`,
      [workspaceId, id],
    );
    return (rowCount ?? 0) > 0;
  }
}
