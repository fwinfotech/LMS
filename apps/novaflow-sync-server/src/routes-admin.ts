import type { AuditService } from '@repo/audit';
import type { Pool } from '@repo/novaflow-database';
import { mintScimToken } from '@repo/scim';
import { envelope, NotFoundError } from '@repo/novaflow-shared-kernel';
import type { FastifyInstance } from 'fastify';

import { authorize, requirePrincipal } from './guards';

export interface AdminRoutesDeps {
  pool: Pool;
  audit: AuditService;
}

/**
 * Admin Console backing routes (057 US7, FR-038/FR-039/FR-041). Session list + revoke (revoked session
 * 401s next request), SSO/SCIM connection GET/PATCH, and SCIM-token rotation. Every privileged action
 * is server-enforced by role (member:manage for sessions; sso:manage/scim:manage for connections) —
 * client affordances are advisory only (Art. III). Typed errors, never 500 (Art. IX).
 */
export function registerAdminRoutes(app: FastifyInstance, deps: AdminRoutesDeps): void {
  const { pool, audit } = deps;

  const assertWorkspace = (paramId: string, principalWs: string): void => {
    if (paramId !== principalWs) throw new NotFoundError('Workspace not found');
  };

  // --- Sessions ---
  // GET active sessions for the workspace's members (join sessions → memberships).
  app.get('/v1/workspaces/:id/admin/sessions', async (req) => {
    const p = requirePrincipal(req);
    const { id: workspaceId } = req.params as { id: string };
    assertWorkspace(workspaceId, p.workspaceId);
    authorize(p, 'member:manage');
    const { rows } = await pool.query(
      `SELECT s.id, s.account_id AS "accountId", s.created, s.last_seen AS "lastSeen", s.expires, s.revoked
       FROM sessions s
       JOIN workspace_members m ON m.account_id = s.account_id
       WHERE m.workspace_id = $1 AND s.revoked = false AND s.expires > now()
       ORDER BY s.last_seen DESC`,
      [workspaceId],
    );
    return envelope(rows);
  });

  // DELETE a session → revoke server-side (the next request with that token 401s).
  app.delete('/v1/workspaces/:id/admin/sessions/:sessionId', async (req) => {
    const p = requirePrincipal(req);
    const { id: workspaceId, sessionId } = req.params as { id: string; sessionId: string };
    assertWorkspace(workspaceId, p.workspaceId);
    authorize(p, 'member:manage');
    // Only a session belonging to a member of THIS workspace may be revoked (Art. II).
    const { rowCount } = await pool.query(
      `UPDATE sessions SET revoked = true
       WHERE id = $1 AND account_id IN (SELECT account_id FROM workspace_members WHERE workspace_id = $2)`,
      [sessionId, workspaceId],
    );
    if ((rowCount ?? 0) === 0) throw new NotFoundError('Session not found');
    await audit.append({ workspaceId, actorId: p.accountId, action: 'session.revoke', target: sessionId });
    return envelope({ sessionId, revoked: true });
  });

  // --- SSO connections ---
  app.get('/v1/workspaces/:id/admin/sso-connections', async (req) => {
    const p = requirePrincipal(req);
    const { id: workspaceId } = req.params as { id: string };
    assertWorkspace(workspaceId, p.workspaceId);
    authorize(p, 'sso:manage');
    const { rows } = await pool.query(
      `SELECT id, slug, kind, jit_enabled AS "jitEnabled", default_role AS "defaultRole",
              enforced, status FROM sso_connections WHERE workspace_id = $1 ORDER BY created DESC`,
      [workspaceId],
    );
    return envelope(rows); // secrets (secret_enc) are NEVER returned (FR-046).
  });

  app.patch(
    '/v1/workspaces/:id/admin/sso-connections/:connId',
    {
      schema: {
        body: {
          type: 'object',
          additionalProperties: false,
          properties: {
            enforced: { type: 'boolean' },
            jitEnabled: { type: 'boolean' },
            status: { type: 'string', enum: ['enabled', 'disabled'] },
          },
        },
      },
    },
    async (req) => {
      const p = requirePrincipal(req);
      const { id: workspaceId, connId } = req.params as { id: string; connId: string };
      assertWorkspace(workspaceId, p.workspaceId);
      authorize(p, 'sso:manage');
      const body = req.body as { enforced?: boolean; jitEnabled?: boolean; status?: string };
      const { rowCount } = await pool.query(
        `UPDATE sso_connections SET
           enforced = COALESCE($3, enforced),
           jit_enabled = COALESCE($4, jit_enabled),
           status = COALESCE($5, status),
           updated = now()
         WHERE workspace_id = $1 AND id = $2`,
        [workspaceId, connId, body.enforced ?? null, body.jitEnabled ?? null, body.status ?? null],
      );
      if ((rowCount ?? 0) === 0) throw new NotFoundError('SSO connection not found');
      await audit.append({ workspaceId, actorId: p.accountId, action: 'sso.connection.update', target: connId, payload: body });
      return envelope({ connId, ...body });
    },
  );

  // --- SCIM connections ---
  app.get('/v1/workspaces/:id/admin/scim-connections', async (req) => {
    const p = requirePrincipal(req);
    const { id: workspaceId } = req.params as { id: string };
    assertWorkspace(workspaceId, p.workspaceId);
    authorize(p, 'scim:manage');
    const { rows } = await pool.query(
      `SELECT id, name, default_role AS "defaultRole", status, last_sync AS "lastSync"
       FROM scim_connections WHERE workspace_id = $1 ORDER BY created DESC`,
      [workspaceId],
    );
    return envelope(rows); // token_digest is NEVER returned (FR-046).
  });

  // Rotate a SCIM token: mint a new one, store only its digest, return the plaintext ONCE.
  app.post('/v1/workspaces/:id/admin/scim-connections/:connId/rotate-token', async (req, reply) => {
    const p = requirePrincipal(req);
    const { id: workspaceId, connId } = req.params as { id: string; connId: string };
    assertWorkspace(workspaceId, p.workspaceId);
    authorize(p, 'scim:manage');
    const minted = mintScimToken();
    const { rowCount } = await pool.query(
      `UPDATE scim_connections SET token_digest = $3, updated = now() WHERE workspace_id = $1 AND id = $2`,
      [workspaceId, connId, minted.digest],
    );
    if ((rowCount ?? 0) === 0) throw new NotFoundError('SCIM connection not found');
    await audit.append({ workspaceId, actorId: p.accountId, action: 'scim.token.rotate', target: connId });
    reply.code(201);
    return envelope({ connId, token: minted.token }); // shown once.
  });
}
