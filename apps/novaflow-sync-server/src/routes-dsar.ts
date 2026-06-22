import type { AuditService } from '@repo/audit';
import {
  type AuditRefSource,
  computeSubjectSubgraph,
  DsarExporter,
} from '@repo/compliance';
import type { Pool } from '@repo/novaflow-database';
import { envelope, NotFoundError } from '@repo/novaflow-shared-kernel';
import type { FastifyInstance } from 'fastify';

import { PgComplianceGraph } from './compliance-pg';
import { authorize, requirePrincipal } from './guards';

export interface DsarRoutesDeps {
  pool: Pool;
  audit: AuditService;
}

/** Audit-ref source: the subject's actor/target footprint, ids only (no PII into the export). */
function auditRefSource(pool: Pool): AuditRefSource {
  return {
    async auditRefsForSubject(workspaceId: string, subjectId: string) {
      const { rows } = await pool.query<{ seq: string; action: string; role: string }>(
        `SELECT seq, action,
                CASE WHEN actor_id = $2 THEN 'actor' ELSE 'target' END AS role
         FROM audit_log WHERE workspace_id = $1 AND (actor_id = $2 OR target = $2) ORDER BY seq ASC`,
        [workspaceId, subjectId],
      );
      return rows.map((r) => ({ seq: Number(r.seq), action: r.action, role: r.role as 'actor' | 'target' }));
    },
  };
}

/**
 * DSAR subject-access export routes (057 US3, FR-017/FR-019/FR-020). Gated on `dsar:export`; strictly
 * per-workspace (Art. II). Produces the machine-readable bounded subject subgraph + manifest with
 * data-minimisation; records a `dsar_jobs` row and audits the export WITHOUT leaking PII into the
 * payload. Unauthorized/cross-workspace requests are typed errors, never 500 (Art. IX).
 */
export function registerDsarRoutes(app: FastifyInstance, deps: DsarRoutesDeps): void {
  const { pool, audit } = deps;
  const graph = new PgComplianceGraph(pool);
  const exporter = new DsarExporter();

  const assertWorkspace = (paramId: string, principalWs: string): void => {
    if (paramId !== principalWs) throw new NotFoundError('Workspace not found');
  };

  // POST /v1/workspaces/:id/dsar/exports — trigger + return the export package.
  app.post(
    '/v1/workspaces/:id/dsar/exports',
    {
      schema: {
        body: {
          type: 'object',
          required: ['subjectId'],
          additionalProperties: false,
          properties: { subjectId: { type: 'string', minLength: 1 } },
        },
      },
    },
    async (req, reply) => {
      const p = requirePrincipal(req);
      const { id: workspaceId } = req.params as { id: string };
      assertWorkspace(workspaceId, p.workspaceId);
      authorize(p, 'dsar:export');
      const { subjectId } = req.body as { subjectId: string };

      const subgraph = await computeSubjectSubgraph(graph, workspaceId, subjectId, auditRefSource(pool));
      const pkg = exporter.export(subgraph);

      const { rows } = await pool.query<{ id: string }>(
        `INSERT INTO dsar_jobs (workspace_id, subject_id, requested_by, manifest)
         VALUES ($1, $2, $3, $4::jsonb) RETURNING id`,
        [workspaceId, subjectId, p.accountId, JSON.stringify(pkg.manifest)],
      );
      // Audit the FACT of export — subject id + counts only, never the exported PII (FR-020).
      await audit.append({
        workspaceId,
        actorId: p.accountId,
        action: 'dsar.export',
        target: subjectId,
        payload: { jobId: rows[0]!.id, categories: pkg.manifest.categories, counts: pkg.manifest.counts },
      });

      reply.code(201);
      return envelope({ jobId: rows[0]!.id, export: pkg });
    },
  );

  // GET /v1/workspaces/:id/dsar/exports/:jobId — the stored job record (manifest) + re-derive package.
  app.get('/v1/workspaces/:id/dsar/exports/:jobId', async (req) => {
    const p = requirePrincipal(req);
    const { id: workspaceId, jobId } = req.params as { id: string; jobId: string };
    assertWorkspace(workspaceId, p.workspaceId);
    authorize(p, 'dsar:export');
    const { rows } = await pool.query<{ subject_id: string; manifest: Record<string, unknown>; created: string }>(
      `SELECT subject_id, manifest, created FROM dsar_jobs WHERE workspace_id = $1 AND id = $2 LIMIT 1`,
      [workspaceId, jobId],
    );
    const job = rows[0];
    if (!job) throw new NotFoundError('Export job not found');
    const subgraph = await computeSubjectSubgraph(graph, workspaceId, job.subject_id, auditRefSource(pool));
    return envelope({ jobId, subjectId: job.subject_id, manifest: job.manifest, export: exporter.export(subgraph) });
  });
}
