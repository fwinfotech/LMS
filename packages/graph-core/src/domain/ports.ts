import type {
  CreateEdgeInput,
  CreateNodeInput,
  GraphEdge,
  GraphNode,
  ID,
  NodeQuery,
  Properties,
} from './types';

/**
 * Repository ports (Art. X hexagonal). Every method is workspace-scoped as its first
 * concern — the application never reads across workspaces (Art. II tenant isolation).
 */
export interface NodeRepository {
  create(input: CreateNodeInput & { id: ID; properties: Properties }): Promise<GraphNode>;
  findById(workspaceId: ID, id: ID): Promise<GraphNode | null>;
  update(workspaceId: ID, id: ID, properties: Properties): Promise<GraphNode | null>;
  softDelete(workspaceId: ID, id: ID): Promise<boolean>;
  query(workspaceId: ID, query: NodeQuery): Promise<GraphNode[]>;
}

export interface EdgeRepository {
  create(input: CreateEdgeInput & { id: ID; properties: Properties }): Promise<GraphEdge>;
  findById(workspaceId: ID, id: ID): Promise<GraphEdge | null>;
  outgoing(workspaceId: ID, from: ID, type?: string): Promise<GraphEdge[]>;
  incoming(workspaceId: ID, to: ID, type?: string): Promise<GraphEdge[]>;
  byType(workspaceId: ID, type: string): Promise<GraphEdge[]>;
  softDelete(workspaceId: ID, id: ID): Promise<boolean>;
}
