import type { ViewingPresence } from './presence';

/**
 * Port for the presence backing (Art. X). The sync-server depends on this interface, never on `pg`
 * directly. The Postgres adapter (`@novaflow/presence/pg`) refreshes presence in place via a PK UPSERT
 * (one row per member+node, FR-015), judges expiry against the SERVER clock (FR-014), removes presence
 * on an explicit leave (FR-016), and sweeps expired rows to keep the store bounded (FR-019). Every
 * method is workspace-scoped (Art. II).
 */
export interface PresenceStore {
  /**
   * Record or refresh the caller's presence on a node with the SERVER `now` as last-seen (FR-011).
   * A repeated heartbeat refreshes in place — exactly one row per (workspace, node, account).
   */
  heartbeat(workspaceId: string, nodeId: string, accountId: string, now: Date): Promise<void>;

  /** The current (unexpired) viewers of a node as of `now`, judged against the server clock (FR-013/FR-014). */
  listActive(
    workspaceId: string,
    nodeId: string,
    now: Date,
    windowMs: number,
  ): Promise<ViewingPresence[]>;

  /** Immediately clear the caller's presence on a node (FR-016). */
  leave(workspaceId: string, nodeId: string, accountId: string): Promise<void>;

  /** Delete every expired presence row as of `now`, keeping the store bounded (FR-019). Returns the count removed. */
  sweep(now: Date, windowMs: number): Promise<number>;
}
