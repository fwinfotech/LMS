import type { AuditService } from '@repo/audit';
import { LegalHoldService } from '@repo/compliance';
import type { Pool } from '@repo/novaflow-database';
import { envelope, NotFoundError } from '@repo/novaflow-shared-kernel';
import type { FastifyInstance } from 'fastify';

import { PgComplianceAudit, PgLegalHoldStore } from './compliance-pg';
import { authorize, requirePrincipal } from './guards';

export interface LegalHoldRoutesDeps {
  pool: Pool;
  audit: AuditService;
}

/**
 * Legal-hold routes (057 US6, FR-032/FR-035/FR-036). Place/release gated on `hold:manage`;
 * per-workspace (Art. II). Place creates the hold + `legal_hold` veto edges over covered nodes;
 * release tombstones them. Both audited; typed errors, never 500 (Art. IX).
 */
export function registerLegalHoldRoutes(app: FastifyInstance, deps: LegalHoldRoutesDeps): void {
  const { pool, audit } = deps;

  const assertWorkspace = (paramId: string, principalWs: string): void => {
    if (paramId !== principalWs) throw new NotFoundError('Workspace not found');
  };
  const service = (workspaceId: string, actorId: string): LegalHoldService =>
    new LegalHoldService(new PgLegalHoldStore(workspaceId, pool), new PgComplianceAudit(audit, workspaceId, actorId));

  app.post(
    '/v1/workspaces/:id/legal-holds',
    {
      schema: {
        body: {
          type: 'object',
          required: ['name'],
          additionalProperties: false,
          properties: {
            name: { type: 'string', minLength: 1 },
            reason: { type: 'string' },
            subjectId: { type: 'string' },
            scopeQuery: { type: 'string' },
          },
        },
      },
    },
    async (req, reply) => {
      const p = requirePrincipal(req);
      const { id: workspaceId } = req.params as { id: string };
      assertWorkspace(workspaceId, p.workspaceId);
      authorize(p, 'hold:manage');
      const body = req.body as { name: string; reason?: string; subjectId?: string; scopeQuery?: string };
      const hold = await service(workspaceId, p.accountId).place({
        name: body.name,
        reason: body.reason ?? '',
        placedBy: p.accountId,
        ...(body.subjectId ? { subjectId: body.subjectId } : {}),
        ...(body.scopeQuery ? { scopeQuery: body.scopeQuery } : {}),
      });
      reply.code(201);
      return envelope(hold);
    },
  );

  app.get('/v1/workspaces/:id/legal-holds', async (req) => {
    const p = requirePrincipal(req);
    const { id: workspaceId } = req.params as { id: string };
    assertWorkspace(workspaceId, p.workspaceId);
    authorize(p, 'hold:manage');
    const { rows } = await pool.query(
      `SELECT id, name, scope_query AS "scopeQuery", subject_id AS "subjectId", reason, placed_by AS "placedBy", status
       FROM legal_holds WHERE workspace_id = $1 ORDER BY created DESC`,
      [workspaceId],
    );
    return envelope(rows);
  });

  app.delete('/v1/workspaces/:id/legal-holds/:holdId', async (req) => {
    const p = requirePrincipal(req);
    const { id: workspaceId, holdId } = req.params as { id: string; holdId: string };
    assertWorkspace(workspaceId, p.workspaceId);
    authorize(p, 'hold:manage');
    const released = await service(workspaceId, p.accountId).release(holdId);
    if (!released) throw new NotFoundError('Legal hold not found or already released');
    return envelope(released);
  });
}
