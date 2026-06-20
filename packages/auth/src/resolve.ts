import {
  type Action,
  can,
  type MembershipRepository,
  type Role,
} from '@novaflow/permissions';

import { keyCan } from './api-keys';

/**
 * Pure principal assembly (FR-010). Given a VERIFIED session (account) or a VERIFIED API key, plus a
 * membership lookup, produce the resolved `ResolvedPrincipal` — or null when no membership exists for
 * the active workspace. No request input feeds the role: it comes only from `workspace_members`
 * (session path) or the key's stored role intersected with its scopes (key path).
 */
export interface ResolvedPrincipal {
  accountId: string;
  workspaceId: string;
  role: Role;
  /** Present for API-key principals: the effective action allow-list = role ∩ scopes. */
  scopes?: Action[];
  kind: 'session' | 'api-key';
}

/** Session path: role is the CURRENT stored membership role (FR-011). */
export async function resolveSessionPrincipal(
  accountId: string,
  workspaceId: string,
  memberships: MembershipRepository,
): Promise<ResolvedPrincipal | null> {
  const role = await memberships.getRole(workspaceId, accountId);
  if (!role) return null;
  return { accountId, workspaceId, role, kind: 'session' };
}

/**
 * API-key path: the key carries its own workspace + attached role + scopes. The resolved scope list
 * is `role ∩ scopes` — any scope the role cannot reach is dropped, so the principal can never
 * escalate (INV-NO-ESCALATION). There is no membership lookup: the key IS the credential.
 */
export function resolveApiKeyPrincipal(input: {
  accountId: string;
  workspaceId: string;
  role: Role;
  scopes: readonly Action[];
}): ResolvedPrincipal {
  const effective = input.scopes.filter((s) => can(input.role, s) && keyCan(input.role, input.scopes, s));
  return {
    accountId: input.accountId,
    workspaceId: input.workspaceId,
    role: input.role,
    scopes: effective,
    kind: 'api-key',
  };
}

/** Whether a resolved principal may perform an action (key principals also gate on their scopes). */
export function principalCan(principal: ResolvedPrincipal, action: Action): boolean {
  if (principal.scopes && !principal.scopes.includes(action)) return false;
  return can(principal.role, action);
}
