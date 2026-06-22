import type { Pool } from '@repo/novaflow-database';
import { ForbiddenError, UnauthorizedError } from '@repo/novaflow-shared-kernel';
import { type Action, PolicyService, type Principal as PolicyPrincipal } from '@repo/permissions';
import { OutOfScopeError } from '@repo/sharing';
import type { FastifyRequest } from 'fastify';

import type { Principal } from './context';
import { resolveTokenPrincipal, type TokenPrincipal } from './token-principal';

const sharedPolicy = new PolicyService();

/** Require an authenticated principal; throws 401 otherwise (Art. III). */
export function requirePrincipal(req: FastifyRequest): Principal {
  if (!req.principal) throw new UnauthorizedError('Authentication required');
  return req.principal;
}

/** Map the request principal onto the permissions Principal. */
export function policyPrincipal(p: Principal): PolicyPrincipal {
  return { accountId: p.accountId, workspaceId: p.workspaceId, role: p.role };
}

/**
 * Enforce an API-key principal's scope gate (FR-016). A session principal has no scope restriction;
 * an API-key principal may only perform actions in `role ∩ scopes`. Throws 403 when the action is
 * outside the key's scopes.
 */
export function assertScope(p: Principal, action: Action): void {
  if (p.scopes && !p.scopes.includes(action)) {
    throw new ForbiddenError(`API key is not scoped for '${action}'`, { action, scopes: p.scopes });
  }
}

/**
 * The single authorization gate for a request principal: BOTH the API-key scope gate (if any) AND
 * the role gate must pass (effective ability = role ∩ scopes for keys; role alone for sessions). All
 * protected routes call this so a scoped key can never escalate (INV-NO-ESCALATION).
 */
export function authorize(p: Principal, action: Action): void {
  assertScope(p, action);
  sharedPolicy.assertCan(policyPrincipal(p), action);
}

/**
 * 055 T016 — resolve a share/embed token into a principal-DISTINCT {@link TokenPrincipal} WITHOUT the
 * member-header 401 path (FR-005/FR-017). The public token routes call this instead of
 * {@link requirePrincipal}: anonymous callers (no member principal) are the expected case here, so an
 * unknown/revoked/expired token throws a typed 404 (never a member-auth 401). The resolved identity can
 * never be passed to {@link authorize} — it has no role — so a token can never escalate to a member.
 */
export async function requireShareToken(pool: Pool, token: string): Promise<TokenPrincipal> {
  return resolveTokenPrincipal(token, { pool });
}

/**
 * Like {@link requireShareToken} but asserts the token is a GUEST token (FR-012/FR-013). A non-guest
 * token presented to a guest-only route is rejected with OUT_OF_SCOPE so a public/intake/embed token can
 * never be used to perform a guest comment.
 */
export async function requireGuest(pool: Pool, token: string): Promise<TokenPrincipal> {
  const principal = await requireShareToken(pool, token);
  if (principal.kind !== 'guest') {
    throw new OutOfScopeError('This token is not a guest token');
  }
  return principal;
}
