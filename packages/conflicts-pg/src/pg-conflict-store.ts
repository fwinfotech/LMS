import type {
  Candidate,
  ConflictCard,
  ConflictStore,
  Resolution,
  StatusFilter,
} from '@repo/conflicts';
import type { Pool } from '@repo/novaflow-database';

interface CardRow {
  id: string;
  workspace_id: string;
  node_id: string;
  field: string;
  candidates: Candidate<unknown>[];
  owner: string;
  status: 'open' | 'resolved';
  created: Date | string;
  resolution: Resolution<unknown> | null;
}

const iso = (v: Date | string): string => (v instanceof Date ? v.toISOString() : new Date(v).toISOString());

const toCard = (r: CardRow): ConflictCard => ({
  id: r.id,
  workspaceId: r.workspace_id,
  nodeId: r.node_id,
  field: r.field,
  candidates: r.candidates ?? [],
  owner: r.owner,
  status: r.status,
  createdAt: iso(r.created),
  ...(r.resolution ? { resolution: r.resolution } : {}),
});

const candidateKey = (c: Candidate<unknown>): string =>
  `${JSON.stringify(c.value)} ${c.author} ${c.clientId}`;

/**
 * Postgres-backed {@link ConflictStore} over `conflict_cards` (052, FR-001). Durable across restarts,
 * shared across instances. The partial-unique index `conflict_cards_open_key` enforces "at most one
 * OPEN card per (workspace, node, field)" at the DB level (FR-006 / INV-CONFLICT-DEDUP), and a
 * conditional `UPDATE ... WHERE status='open'` makes a resolve win deterministically and exactly once
 * under concurrency (INV-RESOLVE-ONCE). Every statement filters by `workspace_id` (Art. II).
 */
export class PgConflictStore implements ConflictStore {
  constructor(private readonly pool: Pool) {}

  async upsertOpen<T>(card: ConflictCard<T>): Promise<ConflictCard<T>> {
    // Try to insert a fresh OPEN card. If an OPEN card already exists for this key the partial-unique
    // index makes the insert a no-op (ON CONFLICT ... DO NOTHING), and we fall through to merge.
    const inserted = await this.pool.query<CardRow>(
      `INSERT INTO conflict_cards (id, workspace_id, node_id, field, candidates, owner, status, created)
       VALUES ($1, $2, $3, $4, $5::jsonb, $6, 'open', now())
       ON CONFLICT (workspace_id, node_id, field) WHERE status = 'open' DO NOTHING
       RETURNING *`,
      [
        card.id,
        card.workspaceId,
        card.nodeId,
        card.field,
        JSON.stringify(card.candidates),
        card.owner,
      ],
    );
    if (inserted.rows[0]) return toCard(inserted.rows[0]) as ConflictCard<T>;

    // An open card already exists: merge any genuinely-new candidate values into it (FR-006), keeping
    // a single open card. We read, dedupe in app code, and write back conditionally on still-open.
    const existing = await this.pool.query<CardRow>(
      `SELECT * FROM conflict_cards
       WHERE workspace_id = $1 AND node_id = $2 AND field = $3 AND status = 'open'`,
      [card.workspaceId, card.nodeId, card.field],
    );
    const row = existing.rows[0];
    if (!row) {
      // Race: the open card was resolved between our insert attempt and this read. Retry the insert
      // once — it should now succeed because the partial-unique index no longer matches.
      return this.upsertOpen(card);
    }
    const seen = new Set(row.candidates.map(candidateKey));
    const merged = [...row.candidates];
    for (const c of card.candidates as Candidate<unknown>[]) {
      const ck = candidateKey(c);
      if (!seen.has(ck)) {
        merged.push(c);
        seen.add(ck);
      }
    }
    if (merged.length !== row.candidates.length) {
      const updated = await this.pool.query<CardRow>(
        `UPDATE conflict_cards SET candidates = $2::jsonb
         WHERE id = $1 AND status = 'open' RETURNING *`,
        [row.id, JSON.stringify(merged)],
      );
      if (updated.rows[0]) return toCard(updated.rows[0]) as ConflictCard<T>;
    }
    return toCard(row) as ConflictCard<T>;
  }

  async listByWorkspace(workspaceId: string, status: StatusFilter): Promise<ConflictCard[]> {
    const rows =
      status === 'all'
        ? await this.pool.query<CardRow>(
            `SELECT * FROM conflict_cards WHERE workspace_id = $1 ORDER BY created DESC`,
            [workspaceId],
          )
        : await this.pool.query<CardRow>(
            `SELECT * FROM conflict_cards WHERE workspace_id = $1 AND status = $2 ORDER BY created DESC`,
            [workspaceId, status],
          );
    return rows.rows.map(toCard);
  }

  async getInWorkspace(workspaceId: string, id: string): Promise<ConflictCard | undefined> {
    const { rows } = await this.pool.query<CardRow>(
      `SELECT * FROM conflict_cards WHERE workspace_id = $1 AND id = $2`,
      [workspaceId, id],
    );
    return rows[0] ? toCard(rows[0]) : undefined;
  }

  async resolveIfOpen<T>(
    workspaceId: string,
    id: string,
    resolution: Resolution<T>,
  ): Promise<ConflictCard<T> | null> {
    // Conditional resolve: flips status ONLY while still open. Two near-simultaneous resolves race on
    // this row-level UPDATE; exactly one matches `status='open'` and returns a row, the other gets
    // zero rows → null (INV-RESOLVE-ONCE). A foreign workspace_id never matches (isolation).
    const { rows } = await this.pool.query<CardRow>(
      `UPDATE conflict_cards
       SET status = 'resolved', resolution = $3::jsonb
       WHERE workspace_id = $1 AND id = $2 AND status = 'open'
       RETURNING *`,
      [workspaceId, id, JSON.stringify(resolution)],
    );
    return rows[0] ? (toCard(rows[0]) as ConflictCard<T>) : null;
  }
}
