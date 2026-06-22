import type { Pool } from '@repo/novaflow-database';

import type { BillingPort } from './billing-port';

/**
 * 060 T048 — the MeteringService (US3). Records billable usage as durable, append-only, idempotent
 * rows in `usage_records`:
 *  - idempotent via the unique (workspace_id, idempotency_key): a retried report increments the period
 *    total by exactly 0 (+1 only the first time) — Art. VI, SC-005.
 *  - append-only: rows are never updated/deleted (the DB trigger blocks it); corrections are NEW
 *    compensating rows — Art. V, SC-006.
 *  - reportPeriod() reconciles the durable recorded total to the provider via BillingPort.reportUsage
 *    so the reported total equals the recorded total (no double-count on retry, FR-020).
 */

export interface RecordUsageInput {
  workspaceId: string;
  metric: string;
  quantity?: number;
  period: string;
  idempotencyKey: string;
  source?: string;
}

export interface PeriodTotal {
  metric: string;
  period: string;
  total: number;
}

export interface MeteringServiceDeps {
  pool: Pool;
  billing: BillingPort;
}

export class MeteringService {
  constructor(private readonly deps: MeteringServiceDeps) {}

  /**
   * Record one billable usage event. Returns true when a NEW row was written, false when the key was
   * already present (idempotent replay → +0). Never throws on a duplicate key.
   */
  async record(input: RecordUsageInput): Promise<boolean> {
    const { rowCount } = await this.deps.pool.query(
      `INSERT INTO usage_records (workspace_id, metric, quantity, period, idempotency_key, source)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (workspace_id, idempotency_key) DO NOTHING`,
      [input.workspaceId, input.metric, input.quantity ?? 1, input.period, input.idempotencyKey, input.source ?? ''],
    );
    return (rowCount ?? 0) > 0;
  }

  /** The total recorded quantity for a (workspace, metric, period). */
  async periodTotal(workspaceId: string, metric: string, period: string): Promise<number> {
    const { rows } = await this.deps.pool.query<{ total: string | null }>(
      `SELECT COALESCE(SUM(quantity), 0) AS total FROM usage_records
       WHERE workspace_id = $1 AND metric = $2 AND period = $3`,
      [workspaceId, metric, period],
    );
    return Number(rows[0]?.total ?? 0);
  }

  /** Per-metric totals for a workspace + period (the usage dashboard, FR-019). */
  async periodTotals(workspaceId: string, period: string): Promise<PeriodTotal[]> {
    const { rows } = await this.deps.pool.query<{ metric: string; total: string }>(
      `SELECT metric, COALESCE(SUM(quantity), 0) AS total FROM usage_records
       WHERE workspace_id = $1 AND period = $2 GROUP BY metric ORDER BY metric`,
      [workspaceId, period],
    );
    return rows.map((r) => ({ metric: r.metric, period, total: Number(r.total) }));
  }

  /**
   * Count metered events for a workspace in a period (feeds the US2 monthly_metered_events limit).
   */
  async meteredEventCount(workspaceId: string, period: string): Promise<number> {
    const { rows } = await this.deps.pool.query<{ n: string }>(
      `SELECT COUNT(*) AS n FROM usage_records WHERE workspace_id = $1 AND period = $2`,
      [workspaceId, period],
    );
    return Number(rows[0]?.n ?? 0);
  }

  /**
   * Report a period's recorded usage to the provider (FR-020). The provider report is keyed by a
   * stable idempotency key per (subscription, metric, period) so a retried report does not double-count
   * at the provider — the reported total then equals the durable recorded total (reconcilable).
   */
  async reportPeriod(
    workspaceId: string,
    providerSubscriptionId: string,
    metric: string,
    period: string,
  ): Promise<number> {
    const total = await this.periodTotal(workspaceId, metric, period);
    await this.deps.billing.reportUsage({
      providerSubscriptionId,
      metric,
      quantity: total,
      period,
      idempotencyKey: `usage:${providerSubscriptionId}:${metric}:${period}`,
    });
    return total;
  }
}
