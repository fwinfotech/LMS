/** Graph node/edge domain shapes (PRD §5.1). `id`/`workspaceId` are UUIDs. */
export type ID = string;

export type Properties = Record<string, unknown>;

export interface GraphNode {
  id: ID;
  workspaceId: ID;
  type: string;
  properties: Properties;
  created: string;
  updated: string;
  deleted: string | null;
}

export interface GraphEdge {
  id: ID;
  workspaceId: ID;
  from: ID;
  to: ID;
  type: string;
  properties: Properties;
  created: string;
  deleted: string | null;
}

export interface CreateNodeInput {
  id?: ID;
  workspaceId: ID;
  type: string;
  properties?: Properties;
}

export interface CreateEdgeInput {
  id?: ID;
  workspaceId: ID;
  from: ID;
  to: ID;
  type: string;
  properties?: Properties;
}

export interface NodeQuery {
  type?: string;
  /** Shallow property equality predicates (NovaQL builds richer plans in 005). */
  propertyEquals?: Record<string, string | number | boolean>;
  limit?: number;
  offset?: number;
}
