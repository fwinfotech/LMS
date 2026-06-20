/** Role hierarchy + ability matrix (PRD §11, Art. III). */
export type Role = 'guest' | 'member' | 'org_admin' | 'org_owner' | 'super_admin';

export const ROLE_ORDER: readonly Role[] = ['guest', 'member', 'org_admin', 'org_owner', 'super_admin'];

export function isRole(value: string): value is Role {
  return (ROLE_ORDER as readonly string[]).includes(value);
}

/** True when `role` is at least as privileged as `min`. */
export function atLeast(role: Role, min: Role): boolean {
  return ROLE_ORDER.indexOf(role) >= ROLE_ORDER.indexOf(min);
}

export type Action =
  | 'node:read'
  | 'node:create'
  | 'node:update'
  | 'node:delete'
  | 'node:grant'
  | 'edge:read'
  | 'edge:create'
  | 'share:create'
  | 'member:manage'
  | 'role:manage'
  | 'workspace:manage'
  | 'analytics:read'
  | 'conflict:read'
  | 'conflict:resolve'
  | 'audit:read'
  | 'attachment:create'
  | 'attachment:read'
  | 'attachment:remove'
  // 060 monetization & ecosystem. Billing/commerce administration (subscribe/change/cancel, manage
  // webhook endpoints, connectors, marketplace installs) is gated at org_owner — the workspace's
  // billing administrator. The server stays the sole authority (Art. III); entitlement gates layer on
  // top of this role gate via PolicyService.assertCan(..., { entitlement }).
  | 'billing:manage';

/** Minimum role required for each action. */
export const MIN_ROLE: Record<Action, Role> = {
  'node:read': 'guest',
  'node:create': 'member',
  'node:update': 'member',
  'node:delete': 'member',
  // 056: authority to ISSUE a grant edge. Gated at member so a member can share their own node; the
  // no-escalation guard (AuthzService.assertCanGrant) enforces a grantor never confers above their own
  // effective level on the target, so this coarse gate alone never permits escalation (FR-010/FR-012).
  'node:grant': 'member',
  'edge:read': 'guest',
  'edge:create': 'member',
  'share:create': 'member',
  'member:manage': 'org_admin',
  'role:manage': 'org_admin',
  'workspace:manage': 'org_owner',
  // Read-only delivery-analytics aggregate (048). Gated at `member` so it can be granted/denied
  // independently of node mutation; a `guest` (share-scoped reader) is denied (FR-008, FR-015).
  'analytics:read': 'member',
  // Durable conflict inbox (052). Reading/resolving a conflict card is a collaboration action gated at
  // `member` so a `guest` (share-scoped reader) is denied; admins/owners inherit it (FR-008/FR-009).
  'conflict:read': 'member',
  'conflict:resolve': 'member',
  // Audit ledger read + chain verification (042). Gated at org_admin so a `member` cannot read the
  // accountability trail of others; the member-facing activity feed is a separate, node:read surface
  // (FR-012). Owners/super-admins inherit it (the trust/status page is an admin attestation).
  'audit:read': 'org_admin',
  // 058 files & attachments. Presign/finalize (create) and download/list (read) are collaboration
  // actions gated at `member` so a `guest` (read-only/share-scoped) cannot upload and the role coarse
  // gate denies them; the target-scoped checks (assertCanModifyTarget / assertCanReadTarget) and
  // ownership-gated removal layer on top (Art. III, FR-014). Removal is gated at member here but
  // additionally ownership-gated at the call site (uploader OR admin/owner) via canModifyNode.
  'attachment:create': 'member',
  'attachment:read': 'member',
  'attachment:remove': 'member',
  // 060: billing/commerce administration. org_owner is the workspace billing administrator (FR-007);
  // a non-owner (member/admin/guest) is denied 403. Owners/super-admins inherit it.
  'billing:manage': 'org_owner',
};

export function can(role: Role, action: Action): boolean {
  return atLeast(role, MIN_ROLE[action]);
}
