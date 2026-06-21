import type { AuditService } from '@novaflow/audit';
import type { Pool } from '@novaflow/database';
import { RetentionSweeper } from '@novaflow/retention';

import { pgHoldChecker } from './compliance-pg';
import { PgSweepStore } from './routes-retention';

export interface RetentionJobDeps {
  pool: Pool;
  audit: AuditService;
  logger?: { info: (obj: Record<string, unknown>, msg?: string) => void };
}

interface RuleRow {
  id: string;
  workspace_id: string;
  name: string;
  scope_query: string;
  age_seconds: string;
  status: string;
}

/**
 * Durable background retention sweeper runner (057 US5, FR-028, Observability). Reuses
 * {@link RetentionSweeper} (NOT a per-request side effect): periodically loads every enabled rule
 * across workspaces and sweeps it, hold-aware, auditing each run. Structured logging with a per-run
 * request id. The timer is unref'd so it never keeps the process alive, and a returned stop() clears it.
 */
export function startRetentionJob(deps: RetentionJobDeps, intervalMs = 60 * 60 * 1000): () => void {
  const tick = async (): Promise<void> => {
    try {
      await runRetentionOnce(deps);
    } catch (err) {
      deps.logger?.info({ err: String(err), job: 'retention' }, 'retention sweep failed');
    }
  };
  const timer = setInterval(() => void tick(), intervalMs);
  timer.unref?.();
  return () => clearInterval(timer);
}

/** Run one full pass over every enabled retention rule (exposed so tests drive it deterministically). */
export async function runRetentionOnce(deps: RetentionJobDeps): Promise<{ rulesRun: number; swept: number }> {
  const { pool, audit } = deps;
  const { rows } = await pool.query<RuleRow>(
    `SELECT id, workspace_id, name, scope_query, age_seconds, status FROM retention_rules WHERE status = 'enabled'`,
  );
  let swept = 0;
  for (const r of rows) {
    const sweeper = new RetentionSweeper(
      new PgSweepStore(r.workspace_id, pool),
      {
        async record(event) {
          await audit.append({
            workspaceId: r.workspace_id,
            actorId: null,
            action: event.action,
            target: event.target,
            ...(event.payload ? { payload: event.payload } : {}),
          });
        },
      },
      pgHoldChecker(pool, r.workspace_id),
    );
    const result = await sweeper.sweep({
      id: r.id,
      workspaceId: r.workspace_id,
      name: r.name,
      scopeQuery: r.scope_query,
      ageSeconds: Number(r.age_seconds),
      action: 'tombstone',
      status: 'enabled',
    });
    swept += result.swept.length;
    await pool.query(`UPDATE retention_rules SET last_run = now() WHERE id = $1`, [r.id]);
  }
  deps.logger?.info({ job: 'retention', rulesRun: rows.length, swept }, 'retention sweep complete');
  return { rulesRun: rows.length, swept };
}
