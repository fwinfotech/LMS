import type { AuditService } from '@repo/audit';
import type { Pool } from '@repo/novaflow-database';
import {
  type RetentionRule,
  RetentionSweeper,
  type SweepAuditSink,
  type SweepCandidate,
  type SweepStore,
  validateRule,
} from '@repo/retention';
import { envelope, NotFoundError } from '@repo/novaflow-shared-kernel';
import type { FastifyInstance } from 'fastify';

import { PgComplianceGraph, pgHoldChecker, resolveScopeNodeIds } from './compliance-pg';
import { authorize, requirePrincipal } from './guards';

export interface RetentionRoutesDeps {
  pool: Pool;
  audit: AuditService;
}

/** Pg-backed {@link SweepStore} bound to one workspace: resolves a rule's scope + ages each candidate. */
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
    return rows.map((r) => ({
      id: r.id,
      ageSeconds: Number(r.age_seconds),
      alreadyTombstoned: r.deleted !== null,
    }));
  }

  async tombstone(nodeId: string): Promise<void> {
    await new PgComplianceGraph(this.pool).tombstoneNode(this.workspaceId, nodeId);
  }
}

function sweepAudit(audit: AuditService, workspaceId: string, actorId: string | null): SweepAuditSink {
  return {
    async record(event: { action: string; target: string; payload?: Record<string, unknown> }) {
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

interface RuleRow {
  id: string;
  name: string;
  scope_query: string;
  age_seconds: string;
  action: string;
  status: string;
}
const mapRule = (workspaceId: string, r: RuleRow): RetentionRule => ({
  id: r.id,
  workspaceId,
  name: r.name,
  scopeQuery: r.scope_query,
  ageSeconds: Number(r.age_seconds),
  action: 'tombstone',
  status: r.status === 'disabled' ? 'disabled' : 'enabled',
});

/**
 * Retention rule + sweep routes (057 US5, FR-027/FR-031). Rule create validates the NovaQL scope at
 * definition time with line/col errors (never a 500, never a silently-broken rule). Manual sweep
 * tombstones in-scope/over-threshold/non-held data, idempotently, and audits the run. Gated on
 * `retention:manage`; per-workspace (Art. II).
 */
export function registerRetentionRoutes(app: FastifyInstance, deps: RetentionRoutesDeps): void {
  const { pool, audit } = deps;

  const assertWorkspace = (paramId: string, principalWs: string): void => {
    if (paramId !== principalWs) throw new NotFoundError('Workspace not found');
  };

  app.post(
    '/v1/workspaces/:id/retention-rules',
    {
      schema: {
        body: {
          type: 'object',
          required: ['name', 'scopeQuery', 'ageSeconds'],
          additionalProperties: false,
          properties: {
            name: { type: 'string', minLength: 1 },
            scopeQuery: { type: 'string', minLength: 1 },
            ageSeconds: { type: 'integer' },
          },
        },
      },
    },
    async (req, reply) => {
      const p = requirePrincipal(req);
      const { id: workspaceId } = req.params as { id: string };
      assertWorkspace(workspaceId, p.workspaceId);
      authorize(p, 'retention:manage');
      const body = req.body as { name: string; scopeQuery: string; ageSeconds: number };

      // Validate at definition time — a bad scope query throws a typed ParseError (line/col, 422).
      const valid = validateRule({ name: body.name, scopeQuery: body.scopeQuery, ageSeconds: body.ageSeconds });
      const { rows } = await pool.query<{ id: string }>(
        `INSERT INTO retention_rules (workspace_id, name, scope_query, age_seconds, action)
         VALUES ($1, $2, $3, $4, 'tombstone') RETURNING id`,
        [workspaceId, valid.name, valid.scopeQuery, valid.ageSeconds],
      );
      await audit.append({
        workspaceId,
        actorId: p.accountId,
        action: 'retention.rule.create',
        target: rows[0]!.id,
        payload: { name: valid.name, ageSeconds: valid.ageSeconds },
      });
      reply.code(201);
      return envelope({ id: rows[0]!.id, name: valid.name, scopeQuery: valid.scopeQuery, ageSeconds: valid.ageSeconds, status: 'enabled' });
    },
  );

  app.get('/v1/workspaces/:id/retention-rules', async (req) => {
    const p = requirePrincipal(req);
    const { id: workspaceId } = req.params as { id: string };
    assertWorkspace(workspaceId, p.workspaceId);
    authorize(p, 'retention:manage');
    const { rows } = await pool.query<RuleRow>(
      `SELECT id, name, scope_query, age_seconds, action, status FROM retention_rules
       WHERE workspace_id = $1 ORDER BY created DESC`,
      [workspaceId],
    );
    return envelope(rows.map((r) => mapRule(workspaceId, r)));
  });

  app.delete('/v1/workspaces/:id/retention-rules/:ruleId', async (req) => {
    const p = requirePrincipal(req);
    const { id: workspaceId, ruleId } = req.params as { id: string; ruleId: string };
    assertWorkspace(workspaceId, p.workspaceId);
    authorize(p, 'retention:manage');
    const { rowCount } = await pool.query(
      `UPDATE retention_rules SET status = 'disabled' WHERE workspace_id = $1 AND id = $2`,
      [workspaceId, ruleId],
    );
    if ((rowCount ?? 0) === 0) throw new NotFoundError('Retention rule not found');
    return envelope({ id: ruleId, status: 'disabled' });
  });

  app.post('/v1/workspaces/:id/retention-rules/:ruleId/sweep', async (req) => {
    const p = requirePrincipal(req);
    const { id: workspaceId, ruleId } = req.params as { id: string; ruleId: string };
    assertWorkspace(workspaceId, p.workspaceId);
    authorize(p, 'retention:manage');
    const { rows } = await pool.query<RuleRow>(
      `SELECT id, name, scope_query, age_seconds, action, status FROM retention_rules
       WHERE workspace_id = $1 AND id = $2 LIMIT 1`,
      [workspaceId, ruleId],
    );
    const ruleRow = rows[0];
    if (!ruleRow) throw new NotFoundError('Retention rule not found');

    const sweeper = new RetentionSweeper(
      new PgSweepStore(workspaceId, pool),
      sweepAudit(audit, workspaceId, p.accountId),
      pgHoldChecker(pool, workspaceId),
    );
    const result = await sweeper.sweep(mapRule(workspaceId, ruleRow));
    await pool.query(`UPDATE retention_rules SET last_run = now() WHERE workspace_id = $1 AND id = $2`, [workspaceId, ruleId]);
    return envelope({ ruleId, swept: result.swept.length, skippedHeld: result.skippedHeld });
  });
}
