import { createHash } from 'node:crypto';

import type { Pool } from '@novaflow/database';
import { type Clock, systemClock } from '@novaflow/shared-kernel';

export interface AuditInput {
  workspaceId: string;
  actorId?: string | null;
  action: string;
  target?: string | null;
  payload?: Record<string, unknown>;
  ip?: string | null;
}

export interface AuditRecord {
  id: string;
  seq: number;
  workspaceId: string;
  actorId: string | null;
  action: string;
  target: string | null;
  payload: Record<string, unknown>;
  prevHash: string | null;
  hash: string;
  created: string;
}

interface AuditRow {
  id: string;
  seq: string;
  workspace_id: string;
  actor_id: string | null;
  action: string;
  target: string | null;
  payload: Record<string, unknown>;
  prev_hash: string | null;
  hash: string;
  created: Date | string;
}

const iso = (v: Date | string): string => (v instanceof Date ? v.toISOString() : new Date(v).toISOString());

const toRecord = (r: AuditRow): AuditRecord => ({
  id: r.id,
  seq: Number(r.seq),
  workspaceId: r.workspace_id,
  actorId: r.actor_id,
  action: r.action,
  target: r.target,
  payload: r.payload ?? {},
  prevHash: r.prev_hash,
  hash: r.hash,
  created: iso(r.created),
});

interface Hashable {
  workspaceId: string;
  actorId: string | null;
  action: string;
  target: string | null;
  payload: Record<string, unknown>;
  created: string;
}

/** Deterministic chain hash: sha256 over the canonical (prevHash + entry) tuple. */
export function computeHash(prevHash: string | null, e: Hashable): string {
  const canonical = JSON.stringify([
    prevHash ?? '',
    e.workspaceId,
    e.actorId ?? '',
    e.action,
    e.target ?? '',
    e.payload ?? {},
    e.created,
  ]);
  return createHash('sha256').update(canonical).digest('hex');
}

/**
 * Append-only, hash-chained audit log (PRD §11). The DB blocks UPDATE/DELETE (Art. V); this
 * service maintains a per-workspace tamper-evident chain. Appends serialize on a per-workspace
 * advisory lock so the chain stays linear under concurrency; verify() detects any forged link.
 */
export class AuditService {
  constructor(
    private readonly pool: Pool,
    private readonly clock: Clock = systemClock,
  ) {}

  async append(input: AuditInput): Promise<AuditRecord> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      // Serialize writers for this workspace so prev_hash is always the true latest.
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [input.workspaceId]);

      const prev = await client.query<{ hash: string }>(
        `SELECT hash FROM audit_log WHERE workspace_id = $1 ORDER BY seq DESC LIMIT 1`,
        [input.workspaceId],
      );
      const prevHash = prev.rows[0]?.hash ?? null;
      const created = this.clock.now().toISOString();
      const actorId = input.actorId ?? null;
      const target = input.target ?? null;
      const payload = input.payload ?? {};
      const hash = computeHash(prevHash, {
        workspaceId: input.workspaceId,
        actorId,
        action: input.action,
        target,
        payload,
        created,
      });

      const { rows } = await client.query<AuditRow>(
        `INSERT INTO audit_log (workspace_id, actor_id, action, target, payload, prev_hash, hash, ip, created)
         VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, $8, $9)
         RETURNING id, seq, workspace_id, actor_id, action, target, payload, prev_hash, hash, created`,
        [input.workspaceId, actorId, input.action, target, JSON.stringify(payload), prevHash, hash, input.ip ?? null, created],
      );
      await client.query('COMMIT');
      return toRecord(rows[0]!);
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  async list(workspaceId: string): Promise<AuditRecord[]> {
    const { rows } = await this.pool.query<AuditRow>(
      `SELECT id, seq, workspace_id, actor_id, action, target, payload, prev_hash, hash, created
       FROM audit_log WHERE workspace_id = $1 ORDER BY seq ASC`,
      [workspaceId],
    );
    return rows.map(toRecord);
  }

  /** Recompute the chain; report the first seq whose link is broken (tamper detection). */
  async verify(workspaceId: string): Promise<{ ok: boolean; brokenAt?: number }> {
    const records = await this.list(workspaceId);
    let prevHash: string | null = null;
    for (const r of records) {
      const expected = computeHash(prevHash, {
        workspaceId: r.workspaceId,
        actorId: r.actorId,
        action: r.action,
        target: r.target,
        payload: r.payload,
        created: r.created,
      });
      if (r.prevHash !== prevHash || r.hash !== expected) {
        return { ok: false, brokenAt: r.seq };
      }
      prevHash = r.hash;
    }
    return { ok: true };
  }
}
