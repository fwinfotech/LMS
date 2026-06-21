import type { AuditService } from '@novaflow/audit';
import { Eraser, subjectPseudonym } from '@novaflow/compliance';
import { NodeKekProvider } from '@novaflow/compliance';
import type { Pool } from '@novaflow/database';
import { envelope, NotFoundError, ValidationFailedError } from '@novaflow/shared-kernel';
import type { FastifyInstance } from 'fastify';

import { PgComplianceAudit, PgComplianceGraph, pgHoldChecker, PgSubjectKeyStore } from './compliance-pg';
import { authorize, requirePrincipal } from './guards';

export interface ErasureRoutesDeps {
  pool: Pool;
  audit: AuditService;
  /** The server master secret the KEK + pseudonym derive from (env in prod; injected in tests). */
  masterSecret: string;
}

/**
 * Right-to-erasure routes (057 US4, FR-021–FR-026). Gated on `data:erase`; per-workspace (Art. II);
 * requires an explicit confirm step (irreversible). Crypto-shreds + pseudonymises so the subject is
 * unreadable everywhere while the append-only chain still verifies; refused/deferred under legal hold;
 * idempotent. Records `erasure_jobs`. Typed errors, never 500 (Art. IX).
 */
export function registerErasureRoutes(app: FastifyInstance, deps: ErasureRoutesDeps): void {
  const { pool, audit, masterSecret } = deps;

  const assertWorkspace = (paramId: string, principalWs: string): void => {
    if (paramId !== principalWs) throw new NotFoundError('Workspace not found');
  };

  app.post(
    '/v1/workspaces/:id/erasures',
    {
      schema: {
        body: {
          type: 'object',
          required: ['subjectId', 'confirm'],
          additionalProperties: false,
          properties: {
            subjectId: { type: 'string', minLength: 1 },
            confirm: { type: 'boolean' },
          },
        },
      },
    },
    async (req, reply) => {
      const p = requirePrincipal(req);
      const { id: workspaceId } = req.params as { id: string };
      assertWorkspace(workspaceId, p.workspaceId);
      authorize(p, 'data:erase');
      const { subjectId, confirm } = req.body as { subjectId: string; confirm: boolean };

      // Explicit confirmation step distinguishes erasure from a recoverable action (FR-026).
      if (confirm !== true) {
        throw new ValidationFailedError('Erasure requires explicit confirmation (confirm: true)', { subjectId });
      }

      const pseudonym = subjectPseudonym(workspaceId, subjectId, masterSecret);
      const eraser = new Eraser({
        graph: new PgComplianceGraph(pool),
        keys: new PgSubjectKeyStore(pool),
        kek: new NodeKekProvider(masterSecret),
        audit: new PgComplianceAudit(audit, workspaceId, p.accountId),
        holds: pgHoldChecker(pool, workspaceId),
        isAlreadyErased: async (ws: string, s: string) => {
          const { rows } = await pool.query(
            `SELECT 1 FROM erasure_jobs WHERE workspace_id = $1 AND subject_id = $2 AND status = 'completed' LIMIT 1`,
            [ws, s],
          );
          return rows.length > 0;
        },
        recordErasure: async ({
          workspaceId: ws,
          subjectId: s,
          requestedBy,
          pseudonym: pseu,
        }: {
          workspaceId: string;
          subjectId: string;
          requestedBy: string;
          pseudonym: string;
        }) => {
          await pool.query(
            `INSERT INTO erasure_jobs (workspace_id, subject_id, requested_by, pseudonym, status)
             VALUES ($1, $2, $3, $4, 'completed')
             ON CONFLICT (workspace_id, subject_id) DO NOTHING`,
            [ws, s, requestedBy, pseu],
          );
        },
      });

      // The eraser throws a typed ConflictError (409) when vetoed by a legal hold (FR-024) — never 500.
      const result = await eraser.erase({ workspaceId, subjectId, requestedBy: p.accountId, pseudonym });
      reply.code(result.status === 'noop' ? 200 : 201);
      return envelope({ subjectId, status: result.status, pseudonym: result.pseudonym });
    },
  );

  // GET /v1/workspaces/:id/erasures/:subjectId — erasure status.
  app.get('/v1/workspaces/:id/erasures/:subjectId', async (req) => {
    const p = requirePrincipal(req);
    const { id: workspaceId, subjectId } = req.params as { id: string; subjectId: string };
    assertWorkspace(workspaceId, p.workspaceId);
    authorize(p, 'data:erase');
    const { rows } = await pool.query<{ status: string; pseudonym: string; created: string }>(
      `SELECT status, pseudonym, created FROM erasure_jobs WHERE workspace_id = $1 AND subject_id = $2 LIMIT 1`,
      [workspaceId, subjectId],
    );
    const job = rows[0];
    if (!job) return envelope({ subjectId, status: 'none' });
    return envelope({ subjectId, status: job.status, pseudonym: job.pseudonym, erasedAt: job.created });
  });
}
