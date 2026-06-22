import type { Pool, Queryable } from '@repo/novaflow-database';

import type { Share, ShareKind, ShareScopeRef } from './share';

/**
 * Server-only Postgres persistence for shares (055 FR-001/FR-002/FR-006). Lives in the
 * `@repo/sharing/pg` subpath so the browser-safe barrel (`index.ts`) never pulls in `pg`
 * (Art. X boundary). Revocation is a soft mark (`revoked_at`) — never a destructive delete (Art. V).
 */

interface ShareRow {
  id: string;
  workspace_id: string;
  kind: string;
  token: string;
  created_by: string | null;
  scope: ShareScopeRef;
  expires_at: Date | string | null;
  revoked_at: Date | string | null;
  created: Date | string;
  updated: Date | string;
}

const iso = (v: Date | string | null): string | null =>
  v === null ? null : v instanceof Date ? v.toISOString() : new Date(v).toISOString();

const toShare = (r: ShareRow): Share => ({
  id: r.id,
  workspaceId: r.workspace_id,
  kind: r.kind as ShareKind,
  token: r.token,
  createdBy: r.created_by,
  scope: r.scope ?? { nodeIds: [] },
  expiresAt: iso(r.expires_at),
  revokedAt: iso(r.revoked_at),
  created: iso(r.created)!,
  updated: iso(r.updated)!,
});

const COLS =
  'id, workspace_id, kind, token, created_by, scope, expires_at, revoked_at, created, updated';

export interface CreateShareInput {
  workspaceId: string;
  kind: ShareKind;
  token: string;
  createdBy: string | null;
  scope: ShareScopeRef;
  expiresAt?: string | null;
}

export class PgShareRepository {
  constructor(private readonly pool: Pool) {}

  async create(input: CreateShareInput, executor?: Queryable): Promise<Share> {
    const q = executor ?? this.pool;
    const { rows } = await q.query<ShareRow>(
      `INSERT INTO shares (workspace_id, kind, token, created_by, scope, expires_at)
       VALUES ($1, $2, $3, $4, $5::jsonb, $6)
       RETURNING ${COLS}`,
      [
        input.workspaceId,
        input.kind,
        input.token,
        input.createdBy,
        JSON.stringify(input.scope),
        input.expiresAt ?? null,
      ],
    );
    return toShare(rows[0]!);
  }

  /** Workspace-scoped read by id (Art. II — never cross-workspace). Null if absent. */
  async getById(workspaceId: string, id: string): Promise<Share | null> {
    const { rows } = await this.pool.query<ShareRow>(
      `SELECT ${COLS} FROM shares WHERE workspace_id = $1 AND id = $2`,
      [workspaceId, id],
    );
    return rows[0] ? toShare(rows[0]) : null;
  }

  /** All shares for a workspace, newest first (Art. II). */
  async listForWorkspace(workspaceId: string, kind?: ShareKind): Promise<Share[]> {
    const clauses = ['workspace_id = $1'];
    const params: unknown[] = [workspaceId];
    if (kind) {
      params.push(kind);
      clauses.push(`kind = $${params.length}`);
    }
    const { rows } = await this.pool.query<ShareRow>(
      `SELECT ${COLS} FROM shares WHERE ${clauses.join(' AND ')} ORDER BY created DESC`,
      params,
    );
    return rows.map(toShare);
  }

  /**
   * Resolve a token to its share row (055 FR-005). The lookup is by exact equality on the UNIQUE token
   * index; the row carries its OWN `workspace_id`, which is then the only workspace the caller may reach
   * (a token from workspace A can never resolve a workspace-B node). Returns null when no row matches —
   * indistinguishable at the HTTP boundary from revoked/expired (FR-028).
   */
  async resolveByToken(token: string): Promise<Share | null> {
    const { rows } = await this.pool.query<ShareRow>(
      `SELECT ${COLS} FROM shares WHERE token = $1`,
      [token],
    );
    return rows[0] ? toShare(rows[0]) : null;
  }

  /**
   * Durably revoke a share (055 FR-006): set `revoked_at`. The next resolution fails immediately —
   * revocation is in the DB, not in memory, so it survives a restart and is correct across instances.
   * Returns true if a live row was revoked (false if absent or already revoked).
   */
  async revoke(workspaceId: string, id: string, executor?: Queryable): Promise<boolean> {
    const q = executor ?? this.pool;
    const res = await q.query(
      `UPDATE shares SET revoked_at = now(), updated = now()
       WHERE workspace_id = $1 AND id = $2 AND revoked_at IS NULL`,
      [workspaceId, id],
    );
    return (res.rowCount ?? 0) > 0;
  }
}

/**
 * Server-only Postgres persistence for intake forms (055 FR-016/FR-023). One row per published form,
 * linked to its `intake`-kind share by `share_id`.
 */
interface IntakeFormRow {
  id: string;
  workspace_id: string;
  share_id: string | null;
  target_type: string;
  field_map: unknown;
  workflow_id: string | null;
  published: boolean;
  created: Date | string;
  updated: Date | string;
}

export interface IntakeFormRecord {
  id: string;
  workspaceId: string;
  shareId: string | null;
  targetType: string;
  fieldMap: unknown;
  workflowId: string | null;
  published: boolean;
}

const toForm = (r: IntakeFormRow): IntakeFormRecord => ({
  id: r.id,
  workspaceId: r.workspace_id,
  shareId: r.share_id,
  targetType: r.target_type,
  fieldMap: r.field_map,
  workflowId: r.workflow_id,
  published: r.published,
});

const FORM_COLS =
  'id, workspace_id, share_id, target_type, field_map, workflow_id, published, created, updated';

export interface CreateIntakeFormInput {
  workspaceId: string;
  shareId: string;
  targetType: string;
  fieldMap: unknown;
  workflowId?: string | null;
  published?: boolean;
}

export class PgIntakeFormRepository {
  constructor(private readonly pool: Pool) {}

  async create(input: CreateIntakeFormInput, executor?: Queryable): Promise<IntakeFormRecord> {
    const q = executor ?? this.pool;
    const { rows } = await q.query<IntakeFormRow>(
      `INSERT INTO intake_forms (workspace_id, share_id, target_type, field_map, workflow_id, published)
       VALUES ($1, $2, $3, $4::jsonb, $5, $6)
       RETURNING ${FORM_COLS}`,
      [
        input.workspaceId,
        input.shareId,
        input.targetType,
        JSON.stringify(input.fieldMap),
        input.workflowId ?? null,
        input.published ?? false,
      ],
    );
    return toForm(rows[0]!);
  }

  async getByShareId(shareId: string): Promise<IntakeFormRecord | null> {
    const { rows } = await this.pool.query<IntakeFormRow>(
      `SELECT ${FORM_COLS} FROM intake_forms WHERE share_id = $1`,
      [shareId],
    );
    return rows[0] ? toForm(rows[0]) : null;
  }

  async setPublished(
    workspaceId: string,
    id: string,
    published: boolean,
    executor?: Queryable,
  ): Promise<boolean> {
    const q = executor ?? this.pool;
    const res = await q.query(
      `UPDATE intake_forms SET published = $3, updated = now() WHERE workspace_id = $1 AND id = $2`,
      [workspaceId, id, published],
    );
    return (res.rowCount ?? 0) > 0;
  }
}

/**
 * Durable, per-source resolution-attempt throttle (055 FR-021/FR-028). A fixed-window counter keyed by
 * `(source, window_start)` so invalid-token resolution throttling and per-source intake rate-limiting
 * survive a restart and are correct across instances (constitution: durable state is durable). Returns
 * the post-increment count for the current window; the caller compares it to the limit.
 */
export class PgShareAttemptCounter {
  constructor(private readonly pool: Pool) {}

  /**
   * Increment and return the count of attempts from `source` in the current `windowMs` window. The
   * window start is floored to a `windowMs` boundary so concurrent increments land on the same row and
   * the unique `(source, window_start)` key makes the UPSERT atomic.
   */
  async increment(
    source: string,
    windowMs: number,
    nowMs: number,
    workspaceId: string | null = null,
  ): Promise<number> {
    const windowStart = new Date(Math.floor(nowMs / windowMs) * windowMs).toISOString();
    const { rows } = await this.pool.query<{ count: number }>(
      `INSERT INTO share_resolve_attempts (workspace_id, source, window_start, count)
       VALUES ($1, $2, $3, 1)
       ON CONFLICT (source, window_start)
       DO UPDATE SET count = share_resolve_attempts.count + 1
       RETURNING count`,
      [workspaceId, source, windowStart],
    );
    return Number(rows[0]?.count ?? 1);
  }
}
