/**
 * Admin Console shared view-models (057 US7, Art. X). Pure, framework-agnostic logic the web (and a
 * future mobile) Admin Console reuses: which panels a role may SEE (advisory only — the server enforces,
 * FR-041), and small projections for sessions / connection status / compliance summaries. No React, no
 * api-client, no infrastructure.
 */

export type AdminRole = 'guest' | 'member' | 'org_admin' | 'org_owner' | 'super_admin';

const ROLE_ORDER: readonly AdminRole[] = ['guest', 'member', 'org_admin', 'org_owner', 'super_admin'];
const atLeast = (role: AdminRole, min: AdminRole): boolean =>
  ROLE_ORDER.indexOf(role) >= ROLE_ORDER.indexOf(min);

export type AdminPanel = 'members' | 'sessions' | 'identity' | 'trust' | 'permissions' | 'compliance';

/** The minimum role each panel's privileged actions require (mirrors the server gates, FR-041). */
export const PANEL_MIN_ROLE: Record<AdminPanel, AdminRole> = {
  members: 'org_admin',
  sessions: 'org_admin',
  identity: 'org_admin',
  trust: 'org_admin',
  permissions: 'member',
  compliance: 'org_owner',
};

/** The panels a role may see (advisory affordances only). A non-admin sees none of the privileged ones. */
export function visiblePanels(role: AdminRole): AdminPanel[] {
  return (Object.keys(PANEL_MIN_ROLE) as AdminPanel[]).filter((panel) =>
    atLeast(role, PANEL_MIN_ROLE[panel]),
  );
}

/** Whether the role may even open the Admin Console (any privileged panel). */
export function canOpenAdminConsole(role: AdminRole): boolean {
  return atLeast(role, 'org_admin');
}

/** Whether a specific panel's privileged actions should be offered to this role (UI affordance). */
export function canUsePanel(role: AdminRole, panel: AdminPanel): boolean {
  return atLeast(role, PANEL_MIN_ROLE[panel]);
}

export interface SessionRowInput {
  id: string;
  accountId: string;
  created: string;
  lastSeen: string;
  expires: string;
  revoked: boolean;
}

export interface SessionRowView {
  id: string;
  accountId: string;
  lastSeen: string;
  /** True when the session is still usable (not revoked, not expired). */
  active: boolean;
  /** Whether the UI may offer a revoke button (an already-revoked session cannot be revoked again). */
  revocable: boolean;
}

/** Project a session row for the sessions panel. */
export function buildSessionRow(input: SessionRowInput, now: number = Date.now()): SessionRowView {
  const active = !input.revoked && Date.parse(input.expires) > now;
  return {
    id: input.id,
    accountId: input.accountId,
    lastSeen: input.lastSeen,
    active,
    revocable: active,
  };
}

export interface ConnectionStatusInput {
  status: string;
  enforced?: boolean;
  lastSync?: string | null;
}

export interface ConnectionStatusView {
  enabled: boolean;
  enforced: boolean;
  lastSyncLabel: string;
}

/** Project an SSO/SCIM connection's status for the identity panel. */
export function buildConnectionStatus(input: ConnectionStatusInput): ConnectionStatusView {
  return {
    enabled: input.status === 'enabled',
    enforced: Boolean(input.enforced),
    lastSyncLabel: input.lastSync ? input.lastSync : 'never',
  };
}

/** Verify-result summary for the trust panel (042 reuse). */
export interface AuditVerifyView {
  ok: boolean;
  label: string;
  brokenAt?: number;
}

export function buildAuditVerifyView(result: { ok: boolean; brokenAt?: number }): AuditVerifyView {
  return result.ok
    ? { ok: true, label: 'Chain intact' }
    : { ok: false, label: `Chain broken at seq ${result.brokenAt ?? '?'}`, ...(result.brokenAt !== undefined ? { brokenAt: result.brokenAt } : {}) };
}
