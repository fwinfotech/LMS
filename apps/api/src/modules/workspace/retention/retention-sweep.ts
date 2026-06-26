import type { AuditService } from '@repo/audit';
import type { Pool } from '@repo/novaflow-database';
import { type RetentionRule, RetentionSweeper, type SweepAuditSink, type SweepCandidate, type SweepStore } from '@repo/retention';

import { PgComplianceGraph, pgHoldChecker, resolveScopeNodeIds } from '../compliance/compliance-pg';

/** Pg-backed SweepStore bound to one workspace: resolves a rule's scope + ages each candidate. */
export class PgSweepStore implements SweepStore {
  constructor(
    readonly workspaceId: string,
    private readonly pool: Pool,
  ) {}

  async candidates(rule: RetentionRule): Promise<SweepCandidate[]> {
    const ids = await resolveScopeNodeIds(this.pool, this.workspaceId, rule.scopeQuery);
    if (ids.length === 0) return [];
    const { rows } = await this.pool.query<{ id: string; age_seconds: string; deleted: string | null }>(
      `SELECT id, EXTRACT(EPOCH FROM (now() - created))::bigint AS age_seconds, deleted
       FROM nodes WHERE workspace_id = $1 AND id = ANY($2)`,
      [this.workspaceId, ids],
    );
    return rows.map((r) => ({ id: r.id, ageSeconds: Number(r.age_seconds), alreadyTombstoned: r.deleted !== null }));
  }

  async tombstone(nodeId: string): Promise<void> {
    await new PgComplianceGraph(this.pool).tombstoneNode(this.workspaceId, nodeId);
  }
}

/** Adapt the concrete append-only AuditService to the retention SweepAuditSink. */
export function sweepAudit(audit: AuditService, workspaceId: string, actorId: string | null): SweepAuditSink {
  return {
    record: async (event) => {
      await audit.append({
        workspaceId,
        actorId,
        action: event.action,
        target: event.target,
        ...(event.payload ? { payload: event.payload } : {}),
      });
    },
  };
}

export interface RuleRow {
  id: string;
  name: string;
  scope_query: string;
  age_seconds: string;
  action: string;
  status: string;
}

export const mapRule = (workspaceId: string, r: RuleRow): RetentionRule => ({
  id: r.id,
  workspaceId,
  name: r.name,
  scopeQuery: r.scope_query,
  ageSeconds: Number(r.age_seconds),
  action: 'tombstone',
  status: r.status === 'disabled' ? 'disabled' : 'enabled',
});

/**
 * The durable cross-workspace retention sweep (057 FR-028), ported from the Fastify sync-server's
 * retention-job. One pass over every ENABLED rule across all workspaces: each is swept hold-aware (legal
 * holds veto via pgHoldChecker), idempotent (already-tombstoned candidates are skipped), and audited; a
 * per-rule `last_run` is stamped. Exposed as a plain function so the sweeper provider and tests both drive it.
 */
export async function runRetentionSweepOnce(pool: Pool, audit: AuditService): Promise<{ rulesRun: number; swept: number }> {
  const { rows } = await pool.query<RuleRow & { workspace_id: string }>(
    `SELECT id, workspace_id, name, scope_query, age_seconds, action, status FROM retention_rules WHERE status = 'enabled'`,
  );
  let swept = 0;
  for (const r of rows) {
    const ws = r.workspace_id;
    const sweeper = new RetentionSweeper(new PgSweepStore(ws, pool), sweepAudit(audit, ws, null), pgHoldChecker(pool, ws));
    const result = await sweeper.sweep(mapRule(ws, r));
    swept += result.swept.length;
    await pool.query(`UPDATE retention_rules SET last_run = now() WHERE id = $1`, [r.id]);
  }
  return { rulesRun: rows.length, swept };
}
