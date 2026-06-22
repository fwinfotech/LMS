import { SsoError } from './errors';

/**
 * SSO enforcement decision (057, FR-006/FR-007). A workspace MAY be marked "SSO-enforced": its members
 * must sign in through the IdP and password sign-in is refused — EXCEPT a designated break-glass owner,
 * who always retains password access so a misconfigured IdP can never lock the workspace out.
 */
export interface EnforcementInput {
  /** Whether the workspace requires SSO for its members. */
  enforced: boolean;
  /** Whether THIS account is the designated break-glass owner (password always allowed). */
  isBreakGlassOwner: boolean;
}

/**
 * Decide whether a PASSWORD sign-in attempt is allowed. Returns silently when allowed; throws a typed
 * {@link SsoError} (`sso_required`) when an SSO-enforced workspace refuses a member's password login.
 * A break-glass owner is always allowed (FR-006), and a non-enforced workspace always allows password
 * (FR-007 — enabling SSO never weakens password auth for non-enforced workspaces).
 */
export function assertPasswordSignInAllowed(input: EnforcementInput): void {
  if (!input.enforced) return; // password always works in a non-enforced workspace.
  if (input.isBreakGlassOwner) return; // break-glass owner is never locked out.
  throw new SsoError('sso_required', 'This workspace requires SSO sign-in');
}

/** Pure predicate form of {@link assertPasswordSignInAllowed} (no throw) for client/UI advisory use. */
export function passwordSignInAllowed(input: EnforcementInput): boolean {
  return !input.enforced || input.isBreakGlassOwner;
}
