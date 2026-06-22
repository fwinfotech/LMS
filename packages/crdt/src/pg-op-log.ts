import type { Pool, Queryable } from '@repo/novaflow-database';

import type { AppendOpInput, OpLogStore, Snapshot, StoredOp } from './op-log';

interface OpRow {
  server_seq: string;
  doc_id: string;
  op: Buffer;
  lamport: string;
  client_id: string;
  created: Date | string;
}

const iso = (v: Date | string): string => (v instanceof Date ? v.toISOString() : new Date(v).toISOString());

interface SnapshotRow {
  doc_id: string;
  version: string;
  state: Buffer;
}

const toStoredOp = (r: OpRow): StoredOp => ({
  serverSeq: Number(r.server_seq),
  docId: r.doc_id,
  op: new Uint8Array(r.op),
  lamport: Number(r.lamport),
  clientId: r.client_id,
  created: iso(r.created),
});

export class PgOpLogStore implements OpLogStore {
  constructor(private readonly pool: Pool) {}

  /** Run on the supplied transaction executor when present, else the pool (042 FR-008 atomic seam). */
  private db(executor?: Queryable): Queryable {
    return executor ?? this.pool;
  }

  async append(
    { workspaceId, docId, op, clientId }: AppendOpInput,
    executor?: Queryable,
  ): Promise<StoredOp> {
    const { rows } = await this.db(executor).query<OpRow>(
      `INSERT INTO crdt_ops (workspace_id, doc_id, op, lamport, client_id)
       VALUES ($1, $2, $3,
               COALESCE((SELECT MAX(lamport) FROM crdt_ops WHERE doc_id = $2), 0) + 1,
               $4)
       RETURNING server_seq, doc_id, op, lamport, client_id, created`,
      [workspaceId, docId, Buffer.from(op), clientId],
    );
    return toStoredOp(rows[0]!);
  }

  async listOps(docId: string, sinceSeq = 0, workspaceId?: string, executor?: Queryable): Promise<StoredOp[]> {
    // Workspace-scoped read (Constitution II): when a workspaceId is supplied, rows from another
    // workspace are filtered out at the database — a guessed cross-workspace docId yields zero rows.
    const { rows } = await this.db(executor).query<OpRow>(
      `SELECT server_seq, doc_id, op, lamport, client_id, created FROM crdt_ops
       WHERE doc_id = $1 AND server_seq > $2 AND ($3::uuid IS NULL OR workspace_id = $3)
       ORDER BY server_seq ASC`,
      [docId, sinceSeq, workspaceId ?? null],
    );
    return rows.map(toStoredOp);
  }

  async latestSnapshot(docId: string, workspaceId?: string, executor?: Queryable): Promise<Snapshot | null> {
    // Snapshots have no workspace column; scope them by joining to an op of the same doc that the
    // caller's workspace owns, so a cross-workspace caller never gets a snapshot for a foreign doc.
    if (workspaceId !== undefined) {
      const owns = await this.db(executor).query(
        `SELECT 1 FROM crdt_ops WHERE doc_id = $1 AND workspace_id = $2 LIMIT 1`,
        [docId, workspaceId],
      );
      if (owns.rowCount === 0) return null;
    }
    const { rows } = await this.db(executor).query<SnapshotRow>(
      `SELECT doc_id, version, state FROM crdt_snapshots
       WHERE doc_id = $1 ORDER BY version DESC LIMIT 1`,
      [docId],
    );
    const r = rows[0];
    return r ? { docId: r.doc_id, version: Number(r.version), state: new Uint8Array(r.state) } : null;
  }

  async saveSnapshot(_workspaceId: string, snapshot: Snapshot): Promise<void> {
    await this.pool.query(
      `INSERT INTO crdt_snapshots (doc_id, version, state)
       VALUES ($1, $2, $3)
       ON CONFLICT (doc_id, version) DO UPDATE SET state = EXCLUDED.state, created = now()`,
      [snapshot.docId, snapshot.version, Buffer.from(snapshot.state)],
    );
  }
}
