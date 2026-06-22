import type { Queryable } from '@repo/novaflow-database';

import type { Update } from './yjs-adapter';

export interface StoredOp {
  serverSeq: number;
  docId: string;
  op: Update;
  lamport: number;
  clientId: string;
  /** ISO8601 server-assigned time of the op (used by time-travel, PRD §7). */
  created: string;
}

export interface Snapshot {
  docId: string;
  /** server_seq up to and including which this snapshot incorporates ops. */
  version: number;
  state: Update;
}

export interface AppendOpInput {
  workspaceId: string;
  docId: string;
  op: Update;
  clientId: string;
}

/**
 * Op-log store (PRD §5.2). The server log is append-only (DB triggers enforce it) so full
 * history remains available for time-travel (§7); GC/compaction is achieved on the *load*
 * path (latest snapshot + ops-since) and on the *client* (bounded local log), never by
 * deleting server ops.
 */
export interface OpLogStore {
  /**
   * Append one op. An optional transaction {@link Queryable} executor (042 FR-008) runs the insert
   * inside the caller's transaction so a doc op-commit and its audit append commit (or roll back) as
   * one. Omitting it preserves the pool-per-call path.
   */
  append(input: AppendOpInput, executor?: Queryable): Promise<StoredOp>;
  /**
   * Ops for a doc after `sinceSeq`. When `workspaceId` is provided the read is scoped to that
   * workspace so a caller can never see another workspace's ops for a guessed `docId`
   * (Constitution II, INV-WORKSPACE-ISOLATION). Omitting it preserves the original unscoped behavior
   * used by internal callers that have already resolved the workspace. An optional executor reads
   * the not-yet-committed state inside a transaction (042).
   */
  listOps(docId: string, sinceSeq?: number, workspaceId?: string, executor?: Queryable): Promise<StoredOp[]>;
  latestSnapshot(docId: string, workspaceId?: string, executor?: Queryable): Promise<Snapshot | null>;
  saveSnapshot(workspaceId: string, snapshot: Snapshot): Promise<void>;
}

/**
 * Client-side bounded history (PRD §11: "cap retained op history, fetch older on demand").
 * Pure: keep only ops after `keepAfterSeq`, capped at `maxOps` most-recent. The server log
 * is untouched (append-only).
 */
export function boundLocalLog(
  ops: readonly StoredOp[],
  maxOps: number,
  keepAfterSeq = 0,
): StoredOp[] {
  const filtered = ops.filter((o) => o.serverSeq > keepAfterSeq);
  return filtered.slice(Math.max(0, filtered.length - maxOps));
}
