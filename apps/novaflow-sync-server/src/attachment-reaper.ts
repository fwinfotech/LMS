import type { Pool } from '@repo/novaflow-database';
import { withTransaction } from '@repo/novaflow-database';
import { type Clock, systemClock } from '@repo/novaflow-shared-kernel';
import type { StoragePort } from '@repo/storage';

export interface ReaperDeps {
  pool: Pool;
  storage: StoragePort;
  /** Upload-URL TTL in seconds; a pending attachment older than this is abandoned (FR-017). */
  uploadTtlSec: number;
  /** Max attachments swept per run (bounded batch). */
  batchSize?: number;
  clock?: Clock;
}

interface PendingRow {
  id: string;
  workspace_id: string;
  storage_key: string;
}

/**
 * Durable reaper for abandoned `pending` attachments (FR-017, SC-005): a presign was issued but the
 * bytes were never uploaded/finalized past the upload TTL. The scan rides the durable
 * `nodes_pending_attachments_idx` partial index (no in-memory queue), soft-deletes each node, detaches
 * its `attached_to` edge, and deletes any partial object (idempotent). Abandoned uploads therefore
 * never surface in listings or counts.
 */
export async function runReaperOnce(deps: ReaperDeps): Promise<number> {
  const clock = deps.clock ?? systemClock;
  const batchSize = deps.batchSize ?? 100;
  const cutoff = new Date(clock.now().getTime() - deps.uploadTtlSec * 1000).toISOString();

  const { rows } = await deps.pool.query<PendingRow>(
    `SELECT id, workspace_id, properties->>'storageKey' AS storage_key
       FROM nodes
      WHERE type = 'attachment'
        AND properties->>'status' = 'pending'
        AND deleted IS NULL
        AND created < $1
      ORDER BY created ASC
      LIMIT $2`,
    [cutoff, batchSize],
  );

  for (const row of rows) {
    await withTransaction(deps.pool, async (client) => {
      // Detach the attachment's edge(s), then soft-delete the node, recording the abandoned terminal
      // status. Append-only audit/history is untouched (Art. V) — there was never a finalize entry.
      await client.query(
        `UPDATE edges SET deleted = now()
          WHERE workspace_id = $1 AND from_id = $2 AND type = 'attached_to' AND deleted IS NULL`,
        [row.workspace_id, row.id],
      );
      await client.query(
        `UPDATE nodes SET properties = properties || '{"status":"removed"}'::jsonb, deleted = now()
          WHERE workspace_id = $1 AND id = $2 AND deleted IS NULL`,
        [row.workspace_id, row.id],
      );
    });
    // Delete the partial object outside the tx (idempotent — a never-uploaded key is simply absent).
    if (row.storage_key) {
      await deps.storage.deleteObject(row.storage_key).catch(() => undefined);
    }
  }

  return rows.length;
}

/**
 * Start a periodic reaper interval. The timer is unref'd so it never keeps the process (or a test)
 * alive, and the returned stop fn clears it on server close.
 */
export function startReaper(deps: ReaperDeps, intervalMs: number): () => void {
  const timer = setInterval(() => {
    void runReaperOnce(deps).catch(() => undefined);
  }, intervalMs);
  timer.unref?.();
  return () => clearInterval(timer);
}
