/**
 * Wire types mirroring the sync-server REST/CRDT API (apps/sync-server/src/routes.ts).
 * Kept independent of the server packages so the client builds standalone for web + RN.
 */

/** Machine-readable error codes, mirroring `@novaflow/shared-kernel` ErrorCode. */
export type ApiErrorCode =
  | 'VALIDATION_FAILED'
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'CONSENT_REQUIRED'
  | 'NOT_FOUND'
  | 'CONFLICT'
  | 'INVALID_STATE_TRANSITION'
  | 'RATE_LIMITED'
  | 'QUOTA_EXCEEDED'
  | 'PARSE_ERROR'
  | 'INTERNAL'
  | 'REQUEST_ERROR'
  | 'NETWORK_ERROR';

export type Properties = Record<string, unknown>;

export interface GraphNode {
  id: string;
  workspaceId: string;
  type: string;
  properties: Properties;
  created: string;
  updated: string;
  deleted: string | null;
}

export interface GraphEdge {
  id: string;
  workspaceId: string;
  from: string;
  to: string;
  type: string;
  properties: Properties;
  created: string;
  deleted: string | null;
}

export interface ImpactResult {
  root: string;
  upstream: string[];
  downstream: string[];
  cycles: string[][];
}

export type QueryResult =
  | { kind: 'nodes'; query: unknown; nodes: GraphNode[] }
  | { kind: 'aggregate'; query: unknown; rows: Array<{ group: string; count: number }> };

export interface DocState {
  docId: string;
  /** base64-encoded Yjs document state. */
  state: string;
  throughSeq: number;
}

export interface StoredOp {
  serverSeq: number;
  lamport: number;
  clientId: string;
  /** base64-encoded Yjs update. */
  op: string;
}

export interface HistoryEntry {
  serverSeq: number;
  lamport: number;
  clientId: string;
  created: string;
}

export interface CreateNodeInput {
  type: string;
  id?: string;
  properties?: Properties;
}

export interface CreateEdgeInput {
  from: string;
  to: string;
  type: string;
  properties?: Properties;
}
