import type { GraphEdge, GraphNode, Properties } from '../domain/types';

export interface NodeRow {
  id: string;
  workspace_id: string;
  type: string;
  properties: Properties;
  created_by: string | null;
  created: Date | string;
  updated: Date | string;
  deleted: Date | string | null;
}

export interface EdgeRow {
  id: string;
  workspace_id: string;
  from_id: string;
  to_id: string;
  type: string;
  properties: Properties;
  created: Date | string;
  deleted: Date | string | null;
}

const iso = (v: Date | string): string => (v instanceof Date ? v.toISOString() : new Date(v).toISOString());

export const NODE_COLUMNS = 'id, workspace_id, type, properties, created_by, created, updated, deleted';
export const EDGE_COLUMNS = 'id, workspace_id, from_id, to_id, type, properties, created, deleted';

export function rowToNode(row: NodeRow): GraphNode {
  return {
    id: row.id,
    workspaceId: row.workspace_id,
    type: row.type,
    properties: row.properties ?? {},
    createdBy: row.created_by ?? null,
    created: iso(row.created),
    updated: iso(row.updated),
    deleted: row.deleted ? iso(row.deleted) : null,
  };
}

export function rowToEdge(row: EdgeRow): GraphEdge {
  return {
    id: row.id,
    workspaceId: row.workspace_id,
    from: row.from_id,
    to: row.to_id,
    type: row.type,
    properties: row.properties ?? {},
    created: iso(row.created),
    deleted: row.deleted ? iso(row.deleted) : null,
  };
}
