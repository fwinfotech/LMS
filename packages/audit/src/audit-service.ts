import { createHash } from 'node:crypto';

import type { Pool, Queryable } from '@repo/novaflow-database';
import { type Clock, systemClock } from '@repo/novaflow-shared-kernel';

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

/**
 * Stable JSON serialization with recursively sorted object keys. Postgres `jsonb` does NOT preserve
 * key insertion order, so an object hashed at append time (in-memory order) must hash identically when
 * read back from `jsonb` at verify time. Sorting keys makes the serialization order-independent so the
 * chain stays verifiable regardless of how the payload round-trips through the DB (042). Arrays keep
 * their order (semantically significant).
 */
function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  const entries = Object.keys(value as Record<string, unknown>)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${stableStringify((value as Record<string, unknown>)[k])}`);
  return `{${entries.join(',')}}`;
}

/**
 * Deterministic chain hash: sha256 over the canonical (prevHash + entry) tuple. The payload is
 * serialized with {@link stableStringify} so the hash is independent of `jsonb` key ordering — the
 * same entry hashes identically whether built in memory (append) or read back from the DB (verify),
 * and an external party re-deriving the chain from an exported list reproduces the head-hash (FR-020).
 */
export function computeHash(prevHash: string | null, e: Hashable): string {
  const canonical = stableStringify([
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

  /**
   * Append one chained entry.
   *
   * - **No `executor`** (default): self-contained — opens its own connection, `BEGIN`s, takes the
   *   per-workspace advisory lock, inserts, `COMMIT`s. Used by the older call sites
   *   (auth/member/conflict routes) that are not part of a larger transaction.
   * - **With an `executor`** (a {@link Queryable} `PoolClient` from `withTransaction`): appends inside
   *   the caller's transaction — takes the advisory lock + inserts on the passed client with NO inner
   *   `BEGIN`/`COMMIT`, so the append and the mutation it accompanies are one atomic unit (FR-008).
   */
  async append(input: AuditInput, executor?: Queryable): Promise<AuditRecord> {
    if (executor) {
      return this.appendOn(executor, input);
    }
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const record = await this.appendOn(client, input);
      await client.query('COMMIT');
      return record;
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  /** Lock + read-prev + insert on a single executor. The caller owns the transaction boundary. */
  private async appendOn(executor: Queryable, input: AuditInput): Promise<AuditRecord> {
    // Serialize writers for this workspace so prev_hash is always the true latest (FR-007). The lock
    // is per-workspace (hashtext of the id) and released at the end of the enclosing transaction.
    await executor.query('SELECT pg_advisory_xact_lock(hashtext($1))', [input.workspaceId]);

    const prev = await executor.query<{ hash: string }>(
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

    const { rows } = await executor.query<AuditRow>(
      `INSERT INTO audit_log (workspace_id, actor_id, action, target, payload, prev_hash, hash, ip, created)
       VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, $8, $9)
       RETURNING id, seq, workspace_id, actor_id, action, target, payload, prev_hash, hash, created`,
      [input.workspaceId, actorId, input.action, target, JSON.stringify(payload), prevHash, hash, input.ip ?? null, created],
    );
    return toRecord(rows[0]!);
  }

  /**
   * The sanctioned, hash-preserving pseudonymise-on-erasure path (057 T013, FR-021/FR-022,
   * Art. V + Art. VIII coexistence).
   *
   * The append-only triggers (0002) forbid UPDATE/DELETE of any `audit_log` row, so a subject's PII
   * can NEVER be removed by rewriting history rows — and it must not be. Instead the payloads stored at
   * append time are already PII-free bounded summaries ({@link redactPayload}), and a person is named in
   * the chain only by their (non-PII) subject id. Erasure renders that subject unreadable by:
   *   1. crypto-shredding the per-subject key (the eraser's job — encrypted content becomes
   *      unrecoverable), and
   *   2. appending THIS new entry, a `subject.pseudonymized` marker that records the stable opaque
   *      pseudonym the subject id now resolves to across every read surface (feed, DSAR re-export).
   *
   * Because this is an APPEND (never an UPDATE/DELETE), the existing chain is untouched and `verify()`
   * still returns `ok: true` with zero history rows deleted. The marker payload carries only the subject
   * id and its pseudonym — no PII is re-introduced (FR-025). Returns the appended record.
   */
  async pseudonymizeSubject(
    input: { workspaceId: string; subjectId: string; pseudonym: string; actorId?: string | null },
    executor?: Queryable,
  ): Promise<AuditRecord> {
    return this.append(
      {
        workspaceId: input.workspaceId,
        actorId: input.actorId ?? null,
        action: 'subject.pseudonymized',
        target: input.subjectId,
        payload: { subjectId: input.subjectId, pseudonym: input.pseudonym },
      },
      executor,
    );
  }

  /**
   * The set of (subjectId -> pseudonym) sanitisations applied for a workspace, derived purely from the
   * append-only `subject.pseudonymized` markers (057). A read path folds this over raw audit/feed/export
   * data so an erased subject appears only as their stable pseudonym, with no row mutated.
   */
  async pseudonymMap(workspaceId: string): Promise<Map<string, string>> {
    const { rows } = await this.pool.query<{ target: string | null; payload: { pseudonym?: string } }>(
      `SELECT target, payload FROM audit_log
       WHERE workspace_id = $1 AND action = 'subject.pseudonymized' ORDER BY seq ASC`,
      [workspaceId],
    );
    const map = new Map<string, string>();
    for (const r of rows) {
      if (r.target && r.payload?.pseudonym) map.set(r.target, r.payload.pseudonym);
    }
    return map;
  }

  /** Every entry for a workspace in seq order (used by verify + the activity projection). */
  async list(workspaceId: string): Promise<AuditRecord[]> {
    const { rows } = await this.pool.query<AuditRow>(
      `SELECT id, seq, workspace_id, actor_id, action, target, payload, prev_hash, hash, created
       FROM audit_log WHERE workspace_id = $1 ORDER BY seq ASC`,
      [workspaceId],
    );
    return rows.map(toRecord);
  }

  /**
   * A workspace-scoped, filtered, seq-cursor page of entries (FR-009/FR-010). Entries are returned in
   * ascending seq order with `seq > cursor`; `nextCursor` is the last seq of a full page (null when
   * the page was not full, i.e. exhausted). Workspace isolation is absolute — `workspace_id` is always
   * the first predicate and is the caller's resolved id, never a client value (Art. II).
   */
  async listPage(workspaceId: string, opts: AuditListOptions = {}): Promise<AuditPage> {
    const limit = clampLimit(opts.limit);
    const clauses = ['workspace_id = $1'];
    const params: unknown[] = [workspaceId];
    const add = (sql: string, value: unknown): void => {
      params.push(value);
      clauses.push(sql.replace('$$', `$${params.length}`));
    };
    if (opts.cursor !== undefined && opts.cursor !== null) add('seq > $$', opts.cursor);
    if (opts.actor) add('actor_id = $$', opts.actor);
    if (opts.action) add('action = $$', opts.action);
    if (opts.target) add('target = $$', opts.target);
    if (opts.from) add('created >= $$', opts.from);
    if (opts.to) add('created <= $$', opts.to);
    params.push(limit + 1);
    const { rows } = await this.pool.query<AuditRow>(
      `SELECT id, seq, workspace_id, actor_id, action, target, payload, prev_hash, hash, created
       FROM audit_log WHERE ${clauses.join(' AND ')} ORDER BY seq ASC LIMIT $${params.length}`,
      params,
    );
    const records = rows.map(toRecord);
    const hasMore = records.length > limit;
    const page = hasMore ? records.slice(0, limit) : records;
    const nextCursor = hasMore ? page[page.length - 1]!.seq : null;
    return { entries: page, nextCursor };
  }

  /**
   * A descending (newest-first) seq-cursor page (`seq < cursor`) for the activity feed's incremental
   * older-item loading (FR-016). Same workspace isolation as {@link listPage}.
   */
  async listPageDesc(workspaceId: string, opts: AuditListOptions = {}): Promise<AuditPage> {
    const limit = clampLimit(opts.limit);
    const clauses = ['workspace_id = $1'];
    const params: unknown[] = [workspaceId];
    if (opts.cursor !== undefined && opts.cursor !== null) {
      params.push(opts.cursor);
      clauses.push(`seq < $${params.length}`);
    }
    params.push(limit + 1);
    const { rows } = await this.pool.query<AuditRow>(
      `SELECT id, seq, workspace_id, actor_id, action, target, payload, prev_hash, hash, created
       FROM audit_log WHERE ${clauses.join(' AND ')} ORDER BY seq DESC LIMIT $${params.length}`,
      params,
    );
    const records = rows.map(toRecord);
    const hasMore = records.length > limit;
    const page = hasMore ? records.slice(0, limit) : records;
    const nextCursor = hasMore ? page[page.length - 1]!.seq : null;
    return { entries: page, nextCursor };
  }

  /**
   * The chain head: the latest entry's hash (null for an empty chain) + the entry count (FR-018).
   * Deterministically re-derivable from an exported entry list (FR-020).
   */
  async head(workspaceId: string): Promise<ChainHead> {
    const { rows } = await this.pool.query<{ hash: string | null; count: string }>(
      `SELECT (SELECT hash FROM audit_log WHERE workspace_id = $1 ORDER BY seq DESC LIMIT 1) AS hash,
              (SELECT count(*) FROM audit_log WHERE workspace_id = $1) AS count`,
      [workspaceId],
    );
    return { headHash: rows[0]?.hash ?? null, count: Number(rows[0]?.count ?? 0) };
  }

  /**
   * Recompute the chain and report the first seq whose link is broken (tamper detection, FR-017). For
   * a very large chain `maxEntries` caps the work and `verifiedThrough` reports the last seq actually
   * checked (a partial — "verified through seq N" — result). An empty chain is trivially `ok: true`.
   */
  async verify(
    workspaceId: string,
    opts: { maxEntries?: number } = {},
  ): Promise<VerifyResult> {
    const records = await this.list(workspaceId);
    const cap = opts.maxEntries ?? records.length;
    let prevHash: string | null = null;
    let checked = 0;
    let lastSeq: number | undefined;
    for (const r of records) {
      if (checked >= cap) {
        return { ok: true, verifiedThrough: lastSeq ?? r.seq };
      }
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
      lastSeq = r.seq;
      checked += 1;
    }
    return { ok: true };
  }
}

export interface AuditListOptions {
  actor?: string | null;
  action?: string | null;
  target?: string | null;
  /** ISO timestamp lower bound (inclusive). */
  from?: string | null;
  /** ISO timestamp upper bound (inclusive). */
  to?: string | null;
  /** Seq cursor: ascending pages return `seq > cursor`, descending return `seq < cursor`. */
  cursor?: number | null;
  limit?: number;
}

export interface AuditPage {
  entries: AuditRecord[];
  nextCursor: number | null;
}

export interface ChainHead {
  headHash: string | null;
  count: number;
}

export interface VerifyResult {
  ok: boolean;
  brokenAt?: number;
  verifiedThrough?: number;
}

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 200;

function clampLimit(limit: number | undefined): number {
  if (limit === undefined || !Number.isFinite(limit)) return DEFAULT_LIMIT;
  return Math.max(1, Math.min(MAX_LIMIT, Math.floor(limit)));
}
