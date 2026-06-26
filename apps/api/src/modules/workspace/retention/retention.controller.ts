import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Post, UseFilters, UseGuards, VERSION_NEUTRAL } from '@nestjs/common';
import type { AuditService } from '@repo/audit';
import type { Pool } from '@repo/novaflow-database';
import { envelope, NotFoundError, ValidationFailedError } from '@repo/novaflow-shared-kernel';
import { RetentionSweeper, validateRule } from '@repo/retention';

import { pgHoldChecker } from '../compliance/compliance-pg';
import { CurrentPrincipal } from '../shared/current-principal.decorator';
import type { Principal } from '../shared/principal';
import { authorize } from '../shared/workspace-authz';
import { WorkspaceExceptionFilter } from '../shared/workspace-exception.filter';
import { WorkspacePrincipalGuard } from '../shared/workspace-principal.guard';
import { NOVAFLOW_AUDIT_SERVICE, NOVAFLOW_POOL } from '../workspace.tokens';
import { mapRule, PgSweepStore, type RuleRow, sweepAudit } from './retention-sweep';

/**
 * Retention rule + sweep routes (057 US5), ported from `routes-retention.ts`. Rule create validates the
 * NovaQL scope at definition time (line/col errors, never a 500). Manual sweep tombstones in-scope /
 * over-threshold / NON-HELD data idempotently (legal holds veto, via pgHoldChecker) and audits the run.
 * Gated retention:manage, per-workspace. Reuses compliance-pg + the shared concrete AuditService. The
 * cross-workspace interval sweep job (retention-job.ts) belongs in apps/worker — not part of this surface.
 */
@Controller({ version: VERSION_NEUTRAL })
@UseGuards(WorkspacePrincipalGuard)
@UseFilters(WorkspaceExceptionFilter)
export class RetentionController {
  constructor(
    @Inject(NOVAFLOW_POOL) private readonly pool: Pool,
    @Inject(NOVAFLOW_AUDIT_SERVICE) private readonly audit: AuditService,
  ) {}

  private assertWorkspace(paramId: string, principalWs: string): void {
    if (paramId !== principalWs) throw new NotFoundError('Workspace not found');
  }

  @Post('v1/workspaces/:id/retention-rules')
  @HttpCode(201)
  async createRule(@CurrentPrincipal() p: Principal, @Param('id') workspaceId: string, @Body() body: { name?: string; scopeQuery?: string; ageSeconds?: number }) {
    this.assertWorkspace(workspaceId, p.workspaceId);
    authorize(p, 'retention:manage');
    if (!body?.name || !body.scopeQuery || typeof body.ageSeconds !== 'number') {
      throw new ValidationFailedError('name, scopeQuery and ageSeconds are required', {});
    }
    // Validate at definition time — a bad scope query throws a typed ParseError (line/col, 422).
    const valid = validateRule({ name: body.name, scopeQuery: body.scopeQuery, ageSeconds: body.ageSeconds });
    const { rows } = await this.pool.query<{ id: string }>(
      `INSERT INTO retention_rules (workspace_id, name, scope_query, age_seconds, action)
       VALUES ($1, $2, $3, $4, 'tombstone') RETURNING id`,
      [workspaceId, valid.name, valid.scopeQuery, valid.ageSeconds],
    );
    await this.audit.append({
      workspaceId,
      actorId: p.accountId,
      action: 'retention.rule.create',
      target: rows[0]!.id,
      payload: { name: valid.name, ageSeconds: valid.ageSeconds },
    });
    return envelope({ id: rows[0]!.id, name: valid.name, scopeQuery: valid.scopeQuery, ageSeconds: valid.ageSeconds, status: 'enabled' });
  }

  @Get('v1/workspaces/:id/retention-rules')
  async listRules(@CurrentPrincipal() p: Principal, @Param('id') workspaceId: string) {
    this.assertWorkspace(workspaceId, p.workspaceId);
    authorize(p, 'retention:manage');
    const { rows } = await this.pool.query<RuleRow>(
      `SELECT id, name, scope_query, age_seconds, action, status FROM retention_rules WHERE workspace_id = $1 ORDER BY created DESC`,
      [workspaceId],
    );
    return envelope(rows.map((r) => mapRule(workspaceId, r)));
  }

  @Delete('v1/workspaces/:id/retention-rules/:ruleId')
  async disableRule(@CurrentPrincipal() p: Principal, @Param('id') workspaceId: string, @Param('ruleId') ruleId: string) {
    this.assertWorkspace(workspaceId, p.workspaceId);
    authorize(p, 'retention:manage');
    const { rowCount } = await this.pool.query(
      `UPDATE retention_rules SET status = 'disabled' WHERE workspace_id = $1 AND id = $2`,
      [workspaceId, ruleId],
    );
    if ((rowCount ?? 0) === 0) throw new NotFoundError('Retention rule not found');
    return envelope({ id: ruleId, status: 'disabled' });
  }

  @Post('v1/workspaces/:id/retention-rules/:ruleId/sweep')
  @HttpCode(200)
  async sweep(@CurrentPrincipal() p: Principal, @Param('id') workspaceId: string, @Param('ruleId') ruleId: string) {
    this.assertWorkspace(workspaceId, p.workspaceId);
    authorize(p, 'retention:manage');
    const { rows } = await this.pool.query<RuleRow>(
      `SELECT id, name, scope_query, age_seconds, action, status FROM retention_rules WHERE workspace_id = $1 AND id = $2 LIMIT 1`,
      [workspaceId, ruleId],
    );
    const ruleRow = rows[0];
    if (!ruleRow) throw new NotFoundError('Retention rule not found');
    const sweeper = new RetentionSweeper(
      new PgSweepStore(workspaceId, this.pool),
      sweepAudit(this.audit, workspaceId, p.accountId),
      pgHoldChecker(this.pool, workspaceId),
    );
    const result = await sweeper.sweep(mapRule(workspaceId, ruleRow));
    await this.pool.query(`UPDATE retention_rules SET last_run = now() WHERE workspace_id = $1 AND id = $2`, [workspaceId, ruleId]);
    return envelope({ ruleId, swept: result.swept.length, skippedHeld: result.skippedHeld });
  }
}
