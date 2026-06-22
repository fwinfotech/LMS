import { ForbiddenError } from '@repo/novaflow-shared-kernel';
import { type Action, PolicyService, type Principal as PolicyPrincipal } from '@repo/permissions';

import type { Principal } from './principal';

/**
 * Ported workspace authorization gate (NovaFlow sync-server `guards.ts`). Unchanged semantics: the
 * effective ability of a request principal is `role ∩ scopes` (API keys carry scopes; sessions don't),
 * so a scoped key can never escalate (INV-NO-ESCALATION). Called from the workspace controllers exactly
 * as the Fastify routes called it.
 */
const sharedPolicy = new PolicyService();

export function policyPrincipal(p: Principal): PolicyPrincipal {
  return { accountId: p.accountId, workspaceId: p.workspaceId, role: p.role };
}

/** API-key scope gate (FR-016): an API-key principal may only act within `role ∩ scopes`. */
export function assertScope(p: Principal, action: Action): void {
  if (p.scopes && !p.scopes.includes(action)) {
    throw new ForbiddenError(`API key is not scoped for '${action}'`, { action, scopes: p.scopes });
  }
}

/** The single authorization gate: BOTH the API-key scope gate (if any) AND the role gate must pass. */
export function authorize(p: Principal, action: Action): void {
  assertScope(p, action);
  sharedPolicy.assertCan(policyPrincipal(p), action);
}

/** Per-row read enforcement (045 T006 / 044 search): the principal sees only readable nodes. */
export function canReadNode(
  p: Principal,
  node: { id: string; workspaceId: string; ownerId?: string | null },
): boolean {
  return sharedPolicy.canReadNode(policyPrincipal(p), node);
}

/** Bare role gate (no API-key scope check) — member/role management uses this directly (US4). */
export function assertRole(p: Principal, action: Action): void {
  sharedPolicy.assertCan(policyPrincipal(p), action);
}
