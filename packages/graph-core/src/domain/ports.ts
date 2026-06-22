import type { Queryable } from '@repo/novaflow-database';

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
 *
 * Write methods accept an optional transaction {@link Queryable} executor (042 FR-008): when supplied
 * the write runs inside the caller's transaction so it can be made atomic with an audit append; when
 * omitted the existing pool-per-call path is preserved.
 */
export interface NodeRepository {
  /** Persists `createdBy` (056 FR-001) when supplied; the server sets it from the resolved Principal. */
  create(
    input: CreateNodeInput & { id: ID; properties: Properties },
    executor?: Queryable,
  ): Promise<GraphNode>;
  findById(workspaceId: ID, id: ID): Promise<GraphNode | null>;
  update(workspaceId: ID, id: ID, properties: Properties, executor?: Queryable): Promise<GraphNode | null>;
  softDelete(workspaceId: ID, id: ID, executor?: Queryable): Promise<boolean>;
  query(workspaceId: ID, query: NodeQuery): Promise<GraphNode[]>;
}

export interface EdgeRepository {
  create(
    input: CreateEdgeInput & { id: ID; properties: Properties },
    executor?: Queryable,
  ): Promise<GraphEdge>;
  findById(workspaceId: ID, id: ID): Promise<GraphEdge | null>;
  outgoing(workspaceId: ID, from: ID, type?: string): Promise<GraphEdge[]>;
  incoming(workspaceId: ID, to: ID, type?: string): Promise<GraphEdge[]>;
  byType(workspaceId: ID, type: string): Promise<GraphEdge[]>;
  softDelete(workspaceId: ID, id: ID): Promise<boolean>;
}
