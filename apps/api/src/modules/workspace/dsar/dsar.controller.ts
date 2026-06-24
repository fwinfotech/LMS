import { Body, Controller, Get, HttpCode, Inject, Param, Post, UseFilters, UseGuards, VERSION_NEUTRAL } from '@nestjs/common';
import type { AuditService } from '@repo/audit';
import { type AuditRefSource, computeSubjectSubgraph, DsarExporter } from '@repo/compliance';
import type { Pool } from '@repo/novaflow-database';
import { envelope, NotFoundError, ValidationFailedError } from '@repo/novaflow-shared-kernel';

import { PgComplianceGraph } from '../compliance/compliance-pg';
import { CurrentPrincipal } from '../shared/current-principal.decorator';
import type { Principal } from '../shared/principal';
import { authorize } from '../shared/workspace-authz';
import { WorkspaceExceptionFilter } from '../shared/workspace-exception.filter';
import { WorkspacePrincipalGuard } from '../shared/workspace-principal.guard';
import { NOVAFLOW_AUDIT_SERVICE, NOVAFLOW_POOL } from '../workspace.tokens';

/**
 * DSAR subject-access export routes (057 US3), ported from `routes-dsar.ts`. Gated on dsar:export, strictly
 * per-workspace (Art. II). Produces the machine-readable bounded subject subgraph + manifest with data
 * minimisation; records a dsar_jobs row and audits the FACT of export (subject id + counts only — never the
 * exported PII, FR-020). Reuses the ported PgComplianceGraph + the shared concrete AuditService.
 */
@Controller({ version: VERSION_NEUTRAL })
@UseGuards(WorkspacePrincipalGuard)
@UseFilters(WorkspaceExceptionFilter)
export class DsarController {
  private readonly graph: PgComplianceGraph;
  private readonly exporter = new DsarExporter();

  constructor(
    @Inject(NOVAFLOW_POOL) private readonly pool: Pool,
    @Inject(NOVAFLOW_AUDIT_SERVICE) private readonly audit: AuditService,
  ) {
    this.graph = new PgComplianceGraph(pool);
  }

  private assertWorkspace(paramId: string, principalWs: string): void {
    if (paramId !== principalWs) throw new NotFoundError('Workspace not found');
  }

  /** The subject's actor/target audit footprint — ids only, no PII into the export. */
  private auditRefSource(): AuditRefSource {
    return {
      auditRefsForSubject: async (workspaceId: string, subjectId: string) => {
        const { rows } = await this.pool.query<{ seq: string; action: string; role: string }>(
          `SELECT seq, action, CASE WHEN actor_id = $2 THEN 'actor' ELSE 'target' END AS role
           FROM audit_log WHERE workspace_id = $1 AND (actor_id = $2 OR target = $2) ORDER BY seq ASC`,
          [workspaceId, subjectId],
        );
        return rows.map((r) => ({ seq: Number(r.seq), action: r.action, role: r.role as 'actor' | 'target' }));
      },
    };
  }

  @Post('v1/workspaces/:id/dsar/exports')
  @HttpCode(201)
  async exportSubject(@CurrentPrincipal() p: Principal, @Param('id') workspaceId: string, @Body() body: { subjectId?: string }) {
    this.assertWorkspace(workspaceId, p.workspaceId);
    authorize(p, 'dsar:export');
    if (!body?.subjectId) throw new ValidationFailedError('A subjectId is required', { field: 'subjectId' });
    const subjectId = body.subjectId;

    const subgraph = await computeSubjectSubgraph(this.graph, workspaceId, subjectId, this.auditRefSource());
    const pkg = this.exporter.export(subgraph);

    const { rows } = await this.pool.query<{ id: string }>(
      `INSERT INTO dsar_jobs (workspace_id, subject_id, requested_by, manifest) VALUES ($1, $2, $3, $4::jsonb) RETURNING id`,
      [workspaceId, subjectId, p.accountId, JSON.stringify(pkg.manifest)],
    );
    // Audit the FACT of export — subject id + counts only, never the exported PII (FR-020).
    await this.audit.append({
      workspaceId,
      actorId: p.accountId,
      action: 'dsar.export',
      target: subjectId,
      payload: { jobId: rows[0]!.id, categories: pkg.manifest.categories, counts: pkg.manifest.counts },
    });
    return envelope({ jobId: rows[0]!.id, export: pkg });
  }

  @Get('v1/workspaces/:id/dsar/exports/:jobId')
  async getExport(@CurrentPrincipal() p: Principal, @Param('id') workspaceId: string, @Param('jobId') jobId: string) {
    this.assertWorkspace(workspaceId, p.workspaceId);
    authorize(p, 'dsar:export');
    const { rows } = await this.pool.query<{ subject_id: string; manifest: Record<string, unknown> }>(
      `SELECT subject_id, manifest, created FROM dsar_jobs WHERE workspace_id = $1 AND id = $2 LIMIT 1`,
      [workspaceId, jobId],
    );
    const job = rows[0];
    if (!job) throw new NotFoundError('Export job not found');
    const subgraph = await computeSubjectSubgraph(this.graph, workspaceId, job.subject_id, this.auditRefSource());
    return envelope({ jobId, subjectId: job.subject_id, manifest: job.manifest, export: this.exporter.export(subgraph) });
  }
}
