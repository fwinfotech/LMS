import type { AuditService } from '@novaflow/audit';
import type {
  ComplianceAuditSink,
  ComplianceGraphPort,
  HoldVetoChecker,
  LegalHold,
  LegalHoldStore,
  SubjectKeyState,
  SubjectKeyStore,
} from '@novaflow/compliance';
import type { Pool } from '@novaflow/database';
import type { GraphEdge, GraphNode } from '@novaflow/graph-core';
import { makeContext, NovaqlExecutor } from '@novaflow/novaql';

const toNode = (r: NodeRow): GraphNode => ({
  id: r.id,
  workspaceId: r.workspace_id,
  type: r.type,
  properties: r.properties ?? {},
  createdBy: r.created_by,
  created: iso(r.created),
  updated: iso(r.updated),
  deleted: r.deleted ? iso(r.deleted) : null,
});
const toEdge = (r: EdgeRow): GraphEdge => ({
  id: r.id,
  workspaceId: r.workspace_id,
  from: r.from_id,
  to: r.to_id,
  type: r.type,
  properties: r.properties ?? {},
  created: iso(r.created),
  deleted: r.deleted ? iso(r.deleted) : null,
});
const iso = (v: Date | string): string => (v instanceof Date ? v.toISOString() : new Date(v).toISOString());

interface NodeRow {
  id: string;
  workspace_id: string;
  type: string;
  properties: Record<string, unknown>;
  created_by: string | null;
  created: Date | string;
  updated: Date | string;
  deleted: Date | string | null;
}
interface EdgeRow {
  id: string;
  workspace_id: string;
  from_id: string;
  to_id: string;
  type: string;
  properties: Record<string, unknown>;
  created: Date | string;
  deleted: Date | string | null;
}

/** Pg-backed compliance graph port (057): the read/traverse/tombstone/pseudonymise surface. */
export class PgComplianceGraph implements ComplianceGraphPort {
  constructor(private readonly pool: Pool) {}

  async findNode(workspaceId: string, id: string): Promise<GraphNode | null> {
    const { rows } = await this.pool.query<NodeRow>(
      `SELECT id, workspace_id, type, properties, created_by, created, updated, deleted
       FROM nodes WHERE workspace_id = $1 AND id = $2 LIMIT 1`,
      [workspaceId, id],
    );
    return rows[0] ? toNode(rows[0]) : null;
  }
  async nodesCreatedBy(workspaceId: string, subjectId: string): Promise<GraphNode[]> {
    const { rows } = await this.pool.query<NodeRow>(
      `SELECT id, workspace_id, type, properties, created_by, created, updated, deleted
       FROM nodes WHERE workspace_id = $1 AND created_by = $2 AND deleted IS NULL`,
      [workspaceId, subjectId],
    );
    return rows.map(toNode);
  }
  async incidentEdges(workspaceId: string, nodeId: string): Promise<GraphEdge[]> {
    const { rows } = await this.pool.query<EdgeRow>(
      `SELECT id, workspace_id, from_id, to_id, type, properties, created, deleted
       FROM edges WHERE workspace_id = $1 AND deleted IS NULL AND (from_id = $2 OR to_id = $2)`,
      [workspaceId, nodeId],
    );
    return rows.map(toEdge);
  }
  async edgesNaming(workspaceId: string, subjectId: string): Promise<GraphEdge[]> {
    const { rows } = await this.pool.query<EdgeRow>(
      `SELECT id, workspace_id, from_id, to_id, type, properties, created, deleted
       FROM edges WHERE workspace_id = $1 AND deleted IS NULL
         AND (properties->>'actor' = $2 OR properties->>'recipient' = $2 OR properties->>'assignee' = $2)`,
      [workspaceId, subjectId],
    );
    return rows.map(toEdge);
  }
  async tombstoneNode(workspaceId: string, id: string): Promise<void> {
    await this.pool.query(`UPDATE nodes SET deleted = now() WHERE workspace_id = $1 AND id = $2 AND deleted IS NULL`, [
      workspaceId,
      id,
    ]);
  }
  async pseudonymizeNode(workspaceId: string, id: string, pseudonym: string): Promise<void> {
    // Replace every string-valued property with the opaque pseudonym (no recoverable PII), keeping
    // non-string structural values. This is an in-place node update (nodes are NOT append-only).
    const node = await this.findNode(workspaceId, id);
    if (!node) return;
    const props: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(node.properties)) {
      props[k] = typeof v === 'string' ? pseudonym : v;
    }
    await this.pool.query(
      `UPDATE nodes SET properties = $3::jsonb, updated = now() WHERE workspace_id = $1 AND id = $2`,
      [workspaceId, id, JSON.stringify(props)],
    );
  }
}

/** Pg-backed subject-key store (057). */
export class PgSubjectKeyStore implements SubjectKeyStore {
  constructor(private readonly pool: Pool) {}
  async get(workspaceId: string, subjectId: string): Promise<SubjectKeyState | null> {
    const { rows } = await this.pool.query<{ wrapped_key: string | null; shredded: boolean }>(
      `SELECT wrapped_key, shredded FROM subject_keys WHERE workspace_id = $1 AND subject_id = $2 LIMIT 1`,
      [workspaceId, subjectId],
    );
    const row = rows[0];
    if (!row) return null;
    return { workspaceId, subjectId, wrappedKey: row.wrapped_key, shredded: row.shredded };
  }
  async ensure(workspaceId: string, subjectId: string, wrappedKey: string): Promise<SubjectKeyState> {
    await this.pool.query(
      `INSERT INTO subject_keys (workspace_id, subject_id, wrapped_key) VALUES ($1, $2, $3)
       ON CONFLICT (workspace_id, subject_id) DO NOTHING`,
      [workspaceId, subjectId, wrappedKey],
    );
    return (await this.get(workspaceId, subjectId))!;
  }
  async shred(workspaceId: string, subjectId: string): Promise<void> {
    await this.pool.query(
      `UPDATE subject_keys SET wrapped_key = NULL, shredded = true, shredded_at = now()
       WHERE workspace_id = $1 AND subject_id = $2`,
      [workspaceId, subjectId],
    );
  }
}

/** Compliance audit sink over the AuditService (records the fact + the hash-preserving pseudonym path). */
export class PgComplianceAudit implements ComplianceAuditSink {
  constructor(
    private readonly audit: AuditService,
    private readonly workspaceId: string,
    private readonly actorId: string | null,
  ) {}
  async record(event: { action: string; target: string; payload?: Record<string, unknown> }): Promise<void> {
    await this.audit.append({
      workspaceId: this.workspaceId,
      actorId: this.actorId,
      action: event.action,
      target: event.target,
      ...(event.payload ? { payload: event.payload } : {}),
    });
  }
  async pseudonymizeSubject(input: { subjectId: string; pseudonym: string }): Promise<void> {
    await this.audit.pseudonymizeSubject({
      workspaceId: this.workspaceId,
      subjectId: input.subjectId,
      pseudonym: input.pseudonym,
      actorId: this.actorId,
    });
  }
}

/** Resolve a NovaQL scope query to node ids within a workspace (used by holds + retention). */
export async function resolveScopeNodeIds(pool: Pool, workspaceId: string, scopeQuery: string): Promise<string[]> {
  const executor = new NovaqlExecutor(pool);
  // `run` parses the source (throws ParseError with line/col on a bad query) + executes it scoped to
  // this workspace only (Art. II).
  const result = await executor.run(workspaceId, scopeQuery, makeContext(null));
  if (result.kind === 'nodes') {
    return result.nodes.map((n) => n.id);
  }
  return [];
}

/** Pg-backed legal-hold store (057 US6). */
export class PgLegalHoldStore implements LegalHoldStore {
  constructor(
    readonly workspaceId: string,
    private readonly pool: Pool,
  ) {}

  async createHold(input: Omit<LegalHold, 'id' | 'workspaceId' | 'status'>): Promise<LegalHold> {
    const { rows } = await this.pool.query<{ id: string }>(
      `INSERT INTO legal_holds (workspace_id, name, scope_query, subject_id, reason, placed_by)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
      [this.workspaceId, input.name, input.scopeQuery, input.subjectId, input.reason, input.placedBy],
    );
    return { id: rows[0]!.id, workspaceId: this.workspaceId, status: 'active', ...input };
  }

  async vetoNodes(holdId: string, nodeIds: string[]): Promise<void> {
    for (const nodeId of nodeIds) {
      // Idempotent: one live legal_hold veto edge per (hold, node). The edge is from the hold's veto
      // marker (carried in properties.hold) to the covered node. Self-edge on the covered node to
      // satisfy the nodes FK (accounts/holds are not nodes).
      const exists = await this.pool.query<{ id: string }>(
        `SELECT id FROM edges WHERE workspace_id = $1 AND type = 'legal_hold' AND to_id = $2
           AND properties->>'hold' = $3 AND deleted IS NULL LIMIT 1`,
        [this.workspaceId, nodeId, holdId],
      );
      if (exists.rows[0]) continue;
      // Only veto an existing node (the FK requires a real node). A subject id that is not a node is
      // covered via the subject-scoped hold check, not an edge.
      const node = await this.pool.query<{ id: string }>(
        `SELECT id FROM nodes WHERE workspace_id = $1 AND id = $2 LIMIT 1`,
        [this.workspaceId, nodeId],
      );
      if (!node.rows[0]) continue;
      await this.pool.query(
        `INSERT INTO edges (workspace_id, from_id, to_id, type, properties)
         VALUES ($1, $2, $2, 'legal_hold', $3::jsonb)`,
        [this.workspaceId, nodeId, JSON.stringify({ hold: holdId })],
      );
    }
  }

  async releaseHold(holdId: string): Promise<LegalHold | null> {
    const { rows } = await this.pool.query<LegalHoldRow>(
      `UPDATE legal_holds SET status = 'released', released_at = now()
       WHERE workspace_id = $1 AND id = $2 AND status = 'active'
       RETURNING id, name, scope_query, subject_id, reason, placed_by, status`,
      [this.workspaceId, holdId],
    );
    const row = rows[0];
    if (!row) return null;
    await this.pool.query(
      `UPDATE edges SET deleted = now()
       WHERE workspace_id = $1 AND type = 'legal_hold' AND properties->>'hold' = $2 AND deleted IS NULL`,
      [this.workspaceId, holdId],
    );
    return mapHold(this.workspaceId, row);
  }

  async activeHolds(): Promise<LegalHold[]> {
    const { rows } = await this.pool.query<LegalHoldRow>(
      `SELECT id, name, scope_query, subject_id, reason, placed_by, status
       FROM legal_holds WHERE workspace_id = $1 AND status = 'active'`,
      [this.workspaceId],
    );
    return rows.map((r) => mapHold(this.workspaceId, r));
  }

  async resolveScope(scopeQuery: string): Promise<string[]> {
    return resolveScopeNodeIds(this.pool, this.workspaceId, scopeQuery);
  }

  async hasLiveVeto(nodeId: string): Promise<boolean> {
    const { rows } = await this.pool.query<{ id: string }>(
      `SELECT id FROM edges WHERE workspace_id = $1 AND type = 'legal_hold' AND to_id = $2 AND deleted IS NULL LIMIT 1`,
      [this.workspaceId, nodeId],
    );
    return rows.length > 0;
  }
}

interface LegalHoldRow {
  id: string;
  name: string;
  scope_query: string | null;
  subject_id: string | null;
  reason: string;
  placed_by: string;
  status: string;
}
const mapHold = (workspaceId: string, r: LegalHoldRow): LegalHold => ({
  id: r.id,
  workspaceId,
  name: r.name,
  scopeQuery: r.scope_query,
  subjectId: r.subject_id,
  reason: r.reason,
  placedBy: r.placed_by,
  status: r.status === 'released' ? 'released' : 'active',
});

/** A no-op hold checker bound to a pool — defers to the LegalHoldService when one is constructed. */
export function pgHoldChecker(pool: Pool, workspaceId: string): HoldVetoChecker {
  const store = new PgLegalHoldStore(workspaceId, pool);
  return {
    async isUnderHold(_ws, ref) {
      const holds = await store.activeHolds();
      if (holds.length === 0) return false;
      if (ref.subjectId && holds.some((h) => h.subjectId === ref.subjectId)) return true;
      if (ref.nodeId) {
        if (await store.hasLiveVeto(ref.nodeId)) return true;
        for (const h of holds) {
          if (h.scopeQuery && (await store.resolveScope(h.scopeQuery)).includes(ref.nodeId)) return true;
        }
      }
      return false;
    },
  };
}
