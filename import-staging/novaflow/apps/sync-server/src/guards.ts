import { type Action, PolicyService, type Principal as PolicyPrincipal } from '@novaflow/permissions';
import { ForbiddenError, UnauthorizedError } from '@novaflow/shared-kernel';
import type { FastifyRequest } from 'fastify';

import type { Principal } from './context';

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
