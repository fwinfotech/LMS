import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Post, UseFilters, UseGuards, VERSION_NEUTRAL } from '@nestjs/common';
import type { AuditService } from '@repo/audit';
import { LegalHoldService } from '@repo/compliance';
import type { Pool } from '@repo/novaflow-database';
import { envelope, NotFoundError, ValidationFailedError } from '@repo/novaflow-shared-kernel';

import { PgComplianceAudit, PgLegalHoldStore } from '../compliance/compliance-pg';
import { CurrentPrincipal } from '../shared/current-principal.decorator';
import type { Principal } from '../shared/principal';
import { authorize } from '../shared/workspace-authz';
import { WorkspaceExceptionFilter } from '../shared/workspace-exception.filter';
import { WorkspacePrincipalGuard } from '../shared/workspace-principal.guard';
import { NOVAFLOW_AUDIT_SERVICE, NOVAFLOW_POOL } from '../workspace.tokens';

/**
 * Legal-hold routes (057 US6), ported from `routes-legal-hold.ts`. Place/release gated on hold:manage,
 * per-workspace (Art. II). Place creates the hold + `legal_hold` veto edges over covered nodes; release
 * tombstones them. Both audited via the CONCRETE AuditService (PgComplianceAudit). DELETE returns 200 with
 * the released hold (not 204). Typed errors, never a 500.
 */
@Controller({ version: VERSION_NEUTRAL })
@UseGuards(WorkspacePrincipalGuard)
@UseFilters(WorkspaceExceptionFilter)
export class LegalHoldController {
  constructor(
    @Inject(NOVAFLOW_POOL) private readonly pool: Pool,
    @Inject(NOVAFLOW_AUDIT_SERVICE) private readonly audit: AuditService,
  ) {}

  private assertWorkspace(paramId: string, principalWs: string): void {
    if (paramId !== principalWs) throw new NotFoundError('Workspace not found');
  }

  private service(workspaceId: string, actorId: string): LegalHoldService {
    return new LegalHoldService(new PgLegalHoldStore(workspaceId, this.pool), new PgComplianceAudit(this.audit, workspaceId, actorId));
  }

  @Post('v1/workspaces/:id/legal-holds')
  @HttpCode(201)
  async place(
    @CurrentPrincipal() p: Principal,
    @Param('id') workspaceId: string,
    @Body() body: { name?: string; reason?: string; subjectId?: string; scopeQuery?: string },
  ) {
    this.assertWorkspace(workspaceId, p.workspaceId);
    authorize(p, 'hold:manage');
    if (!body?.name || body.name.length < 1) throw new ValidationFailedError('A hold name is required', { field: 'name' });
    const hold = await this.service(workspaceId, p.accountId).place({
      name: body.name,
      reason: body.reason ?? '',
      placedBy: p.accountId,
      ...(body.subjectId ? { subjectId: body.subjectId } : {}),
      ...(body.scopeQuery ? { scopeQuery: body.scopeQuery } : {}),
    });
    return envelope(hold);
  }

  @Get('v1/workspaces/:id/legal-holds')
  async list(@CurrentPrincipal() p: Principal, @Param('id') workspaceId: string) {
    this.assertWorkspace(workspaceId, p.workspaceId);
    authorize(p, 'hold:manage');
    const { rows } = await this.pool.query(
      `SELECT id, name, scope_query AS "scopeQuery", subject_id AS "subjectId", reason, placed_by AS "placedBy", status
       FROM legal_holds WHERE workspace_id = $1 ORDER BY created DESC`,
      [workspaceId],
    );
    return envelope(rows);
  }

  @Delete('v1/workspaces/:id/legal-holds/:holdId')
  async release(@CurrentPrincipal() p: Principal, @Param('id') workspaceId: string, @Param('holdId') holdId: string) {
    this.assertWorkspace(workspaceId, p.workspaceId);
    authorize(p, 'hold:manage');
    const released = await this.service(workspaceId, p.accountId).release(holdId);
    if (!released) throw new NotFoundError('Legal hold not found or already released');
    return envelope(released);
  }
}
