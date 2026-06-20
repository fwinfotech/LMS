/**
 * Framework-agnostic activity-feed types (Art. X). No pg / React / Fastify import — these are the
 * shared shapes the projection produces and that web + mobile render.
 */

/** A minimal audit record the projection needs (mirror of @novaflow/audit AuditRecord fields). */
export interface AuditInputRecord {
  seq: number;
  workspaceId: string;
  actorId: string | null;
  action: string;
  target: string | null;
  payload: Record<string, unknown>;
  created: string;
}

/** A minimal CRDT op record the projection needs (mirror of @novaflow/crdt StoredOp fields). */
export interface CrdtOpInputRecord {
  serverSeq: number;
  docId: string;
  clientId: string;
  created: string;
}

/** A deep-link target into the time-travel view for a document change (FR-015). */
export interface DeepLinkTarget {
  docId: string;
  version: number;
}

/** One derived, read-only feed element (never stored). */
export interface ActivityItem {
  /** Stable key: `audit:<seq>` or `op:<docId>:<serverSeq>`. */
  id: string;
  kind: 'audit' | 'doc';
  actorId: string | null;
  action: string;
  target: string | null;
  /** Plain-language description (FR-014). */
  description: string;
  /** ISO timestamp — the reverse-chronological sort key. */
  created: string;
  /** Tiebreak + incremental cursor. */
  seq: number;
  /** Present for document items → `/history?doc=&version=` (FR-015); null otherwise. */
  deepLink: DeepLinkTarget | null;
}
