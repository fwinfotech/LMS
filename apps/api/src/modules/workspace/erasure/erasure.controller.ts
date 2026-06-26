import { Body, Controller, Get, Inject, Param, Post, Res, UseFilters, UseGuards, VERSION_NEUTRAL } from '@nestjs/common';
import type { AuditService } from '@repo/audit';
import { Eraser, NodeKekProvider, subjectPseudonym } from '@repo/compliance';
import type { Pool } from '@repo/novaflow-database';
import { envelope, NotFoundError, ValidationFailedError } from '@repo/novaflow-shared-kernel';
import type { Response } from 'express';

import { PgComplianceAudit, PgComplianceGraph, pgHoldChecker, PgSubjectKeyStore } from '../compliance/compliance-pg';
import { CurrentPrincipal } from '../shared/current-principal.decorator';
import type { Principal } from '../shared/principal';
import { rejectUnknownKeys } from '../shared/validate';
import { authorize } from '../shared/workspace-authz';
import { WorkspaceExceptionFilter } from '../shared/workspace-exception.filter';
import { WorkspacePrincipalGuard } from '../shared/workspace-principal.guard';
import { COMPLIANCE_MASTER_SECRET, NOVAFLOW_AUDIT_SERVICE, NOVAFLOW_POOL } from '../workspace.tokens';

/**
 * Right-to-erasure routes (057 US4), ported from `routes-erasure.ts`. Gated on data:erase, per-workspace,
 * requires an explicit confirm (irreversible, FR-026). Crypto-shreds + pseudonymises so the subject is
 * unreadable everywhere while the append-only chain still verifies; REFUSED (409) under a legal hold
 * (FR-024); idempotent (a second erase is a noop). Records erasure_jobs. Reuses compliance-pg + the shared
 * concrete AuditService + COMPLIANCE_MASTER_SECRET. POST status is DYNAMIC (201 erased / 200 noop).
 */
@Controller({ version: VERSION_NEUTRAL })
@UseGuards(WorkspacePrincipalGuard)
@UseFilters(WorkspaceExceptionFilter)
export class ErasureController {
  constructor(
    @Inject(NOVAFLOW_POOL) private readonly pool: Pool,
    @Inject(NOVAFLOW_AUDIT_SERVICE) private readonly audit: AuditService,
    @Inject(COMPLIANCE_MASTER_SECRET) private readonly masterSecret: string,
  ) {}

  private assertWorkspace(paramId: string, principalWs: string): void {
    if (paramId !== principalWs) throw new NotFoundError('Workspace not found');
  }

  @Post('v1/workspaces/:id/erasures')
  async erase(
    @CurrentPrincipal() p: Principal,
    @Param('id') workspaceId: string,
    @Body() body: { subjectId?: string; confirm?: boolean },
    @Res({ passthrough: true }) res: Response,
  ) {
    this.assertWorkspace(workspaceId, p.workspaceId);
    authorize(p, 'data:erase');
    rejectUnknownKeys(body, ['subjectId', 'confirm']); // Fastify schema: additionalProperties: false
    if (!body?.subjectId) throw new ValidationFailedError('A subjectId is required', { field: 'subjectId' });
    // Explicit confirmation distinguishes erasure from a recoverable action (FR-026).
    if (body.confirm !== true) {
      throw new ValidationFailedError('Erasure requires explicit confirmation (confirm: true)', { subjectId: body.subjectId });
    }
    const subjectId = body.subjectId;
    const pseudonym = subjectPseudonym(workspaceId, subjectId, this.masterSecret);
    const eraser = new Eraser({
      graph: new PgComplianceGraph(this.pool),
      keys: new PgSubjectKeyStore(this.pool),
      kek: new NodeKekProvider(this.masterSecret),
      audit: new PgComplianceAudit(this.audit, workspaceId, p.accountId),
      holds: pgHoldChecker(this.pool, workspaceId),
      isAlreadyErased: async (ws, s) => {
        const { rows } = await this.pool.query(
          `SELECT 1 FROM erasure_jobs WHERE workspace_id = $1 AND subject_id = $2 AND status = 'completed' LIMIT 1`,
          [ws, s],
        );
        return rows.length > 0;
      },
      recordErasure: async ({ workspaceId: ws, subjectId: s, requestedBy, pseudonym: pseu }) => {
        await this.pool.query(
          `INSERT INTO erasure_jobs (workspace_id, subject_id, requested_by, pseudonym, status)
           VALUES ($1, $2, $3, $4, 'completed') ON CONFLICT (workspace_id, subject_id) DO NOTHING`,
          [ws, s, requestedBy, pseu],
        );
      },
    });
    // A legal hold vetoes erasure with a typed ConflictError (409) — never a 500 (FR-024).
    const result = await eraser.erase({ workspaceId, subjectId, requestedBy: p.accountId, pseudonym });
    res.status(result.status === 'noop' ? 200 : 201);
    return envelope({ subjectId, status: result.status, pseudonym: result.pseudonym });
  }

  @Get('v1/workspaces/:id/erasures/:subjectId')
  async status(@CurrentPrincipal() p: Principal, @Param('id') workspaceId: string, @Param('subjectId') subjectId: string) {
    this.assertWorkspace(workspaceId, p.workspaceId);
    authorize(p, 'data:erase');
    const { rows } = await this.pool.query<{ status: string; pseudonym: string; created: string }>(
      `SELECT status, pseudonym, created FROM erasure_jobs WHERE workspace_id = $1 AND subject_id = $2 LIMIT 1`,
      [workspaceId, subjectId],
    );
    const job = rows[0];
    if (!job) return envelope({ subjectId, status: 'none' });
    return envelope({ subjectId, status: job.status, pseudonym: job.pseudonym, erasedAt: job.created });
  }
}
