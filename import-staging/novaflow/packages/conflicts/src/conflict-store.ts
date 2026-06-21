import type { ConflictCard, Resolution } from './conflict';

/** Status filter for the inbox listing (FR-003). */
export type StatusFilter = 'open' | 'resolved' | 'all';

/**
 * Port for the durable backing of the conflict inbox (Art. X). The domain service depends on this
 * interface, never on `pg`, so the `@novaflow/conflicts` package stays browser-safe; the Postgres
 * adapter lives in `@novaflow/conflicts-pg`. The default in-memory adapter preserves the historic
 * single-instance behavior for unit tests.
 *
 * Every method is workspace-scoped: a `workspaceId` is required and the store filters by it on every
 * read/list/resolve so no card from another workspace is ever returned (Art. II / INV-WORKSPACE-
 * ISOLATION). The "at most one OPEN card per (workspace, node, field)" rule (FR-006 / INV-CONFLICT-
 * DEDUP) is the store's responsibility: `upsertOpen` either returns the existing open card (merging
 * new candidates) or creates one, and `resolveIfOpen` is a conditional resolve that flips the status
 * exactly once even under a concurrent retry (INV-RESOLVE-ONCE).
 */
export interface ConflictStore {
  /**
   * Idempotently open a card for (workspace, node, field): if an OPEN card already exists, merge any
   * NEW candidate values into it and return it (deduped — never a second open card); otherwise create
   * and return the given card. The returned card is always the canonical OPEN one for that key.
   */
  upsertOpen<T>(card: ConflictCard<T>): Promise<ConflictCard<T>>;

  /** List the workspace's cards, filtered by status, newest-first. */
  listByWorkspace(workspaceId: string, status: StatusFilter): Promise<ConflictCard[]>;

  /** Fetch a single card by id, scoped to the workspace (foreign ids return undefined). */
  getInWorkspace(workspaceId: string, id: string): Promise<ConflictCard | undefined>;

  /**
   * Resolve a card ONLY if it is currently open: flips status to `resolved` and stores the resolution,
   * returning the now-resolved card. Returns `null` when the card is not open (already resolved or a
   * concurrent resolve won) so the caller can return the existing resolution without a second audit
   * entry. The conditional flip makes the winner deterministic under two near-simultaneous resolves.
   */
  resolveIfOpen<T>(
    workspaceId: string,
    id: string,
    resolution: Resolution<T>,
  ): Promise<ConflictCard<T> | null>;
}
