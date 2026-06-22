import type { Pool } from '@repo/novaflow-database';

import type { ViewingPresence } from './presence';
import type { PresenceStore } from './presence-store';

interface PresenceRow {
  workspace_id: string;
  node_id: string;
  account_id: string;
  last_seen: Date | string;
}

const iso = (v: Date | string): string => (v instanceof Date ? v.toISOString() : new Date(v).toISOString());

const toPresence = (r: PresenceRow): ViewingPresence => ({
  workspaceId: r.workspace_id,
  nodeId: r.node_id,
  accountId: r.account_id,
  lastSeen: iso(r.last_seen),
});

/**
 * Postgres-backed {@link PresenceStore} over the `presence` table (052). A heartbeat is a PK UPSERT, so
 * one member viewing one node is exactly one row that refreshes in place (FR-015). The viewer query
 * filters on `last_seen` vs the SERVER `now` so expiry is judged against the server clock, never a
 * client value (FR-014, clock-skew safety). `leave` deletes immediately (FR-016); `sweep` is a bounded
 * DELETE of expired rows (FR-019). Every statement filters by `workspace_id` (Art. II) — presence in
 * its own table can never enter a graph traversal (INV-PRESENCE-NOT-IN-GRAPH).
 */
export class PgPresenceStore implements PresenceStore {
  constructor(private readonly pool: Pool) {}

  async heartbeat(workspaceId: string, nodeId: string, accountId: string, now: Date): Promise<void> {
    await this.pool.query(
      `INSERT INTO presence (workspace_id, node_id, account_id, last_seen)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (workspace_id, node_id, account_id)
       DO UPDATE SET last_seen = EXCLUDED.last_seen`,
      [workspaceId, nodeId, accountId, now.toISOString()],
    );
  }

  async listActive(
    workspaceId: string,
    nodeId: string,
    now: Date,
    windowMs: number,
  ): Promise<ViewingPresence[]> {
    // Expiry cutoff computed from the SERVER now: a row is active iff last_seen > now - window.
    const cutoff = new Date(now.getTime() - windowMs).toISOString();
    const { rows } = await this.pool.query<PresenceRow>(
      `SELECT workspace_id, node_id, account_id, last_seen FROM presence
       WHERE workspace_id = $1 AND node_id = $2 AND last_seen > $3
       ORDER BY last_seen DESC`,
      [workspaceId, nodeId, cutoff],
    );
    return rows.map(toPresence);
  }

  async leave(workspaceId: string, nodeId: string, accountId: string): Promise<void> {
    await this.pool.query(
      `DELETE FROM presence WHERE workspace_id = $1 AND node_id = $2 AND account_id = $3`,
      [workspaceId, nodeId, accountId],
    );
  }

  async sweep(now: Date, windowMs: number): Promise<number> {
    const cutoff = new Date(now.getTime() - windowMs).toISOString();
    const { rowCount } = await this.pool.query(`DELETE FROM presence WHERE last_seen <= $1`, [cutoff]);
    return rowCount ?? 0;
  }
}
