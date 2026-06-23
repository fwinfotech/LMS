import type { Pool } from '@repo/novaflow-database';
import { isRole, type Role } from '@repo/permissions';
import { digestScimToken, isScimToken, verifyScimToken } from '@repo/scim';

import type { ScimPrincipal } from './scim-principal';
type HeaderRequest = { headers: Record<string, string | string[] | undefined> };

/**
 * Resolve a SCIM bearer token to a {@link ScimPrincipal} (057 T017/T040, FR-009, Art. II). DISTINCT
 * from the user/session principal seam: it never produces a `req.principal`. The presented token is
 * digested and matched (constant-time) against `scim_connections.token_digest`; the resolved principal
 * is scoped to exactly that connection's single workspace. A missing/invalid/revoked token resolves
 * null (the route then emits the SCIM 401 error). No token can ever read/mutate another workspace.
 */
export async function resolveScimPrincipal(req: HeaderRequest, pool: Pool): Promise<ScimPrincipal | null> {
  const auth = req.headers['authorization'];
  if (!auth) return null;
  const value = Array.isArray(auth) ? auth[0]! : auth;
  const m = /^Bearer\s+(.+)$/i.exec(value.trim());
  if (!m) return null;
  const token = m[1]!.trim();
  if (!isScimToken(token)) return null;

  // Index lookup by digest, then constant-time verify (the digest is the persisted form, FR-046).
  const digest = digestScimToken(token);
  const { rows } = await pool.query<{
    id: string;
    workspace_id: string;
    token_digest: string;
    default_role: string;
    status: string;
  }>(
    `SELECT id, workspace_id, token_digest, default_role, status
     FROM scim_connections WHERE token_digest = $1 AND status = 'enabled' LIMIT 1`,
    [digest],
  );
  const row = rows[0];
  if (!row) return null;
  if (!verifyScimToken(token, row.token_digest)) return null;

  const defaultRole: Role = isRole(row.default_role) ? row.default_role : 'member';
  return {
    connectionId: row.id,
    workspaceId: row.workspace_id,
    defaultRole,
    kind: 'scim',
  };
}
