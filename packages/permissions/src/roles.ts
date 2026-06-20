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
  | 'edge:read'
  | 'edge:create'
  | 'share:create'
  | 'member:manage'
  | 'role:manage'
  | 'workspace:manage'
  | 'analytics:read';

/** Minimum role required for each action. */
export const MIN_ROLE: Record<Action, Role> = {
  'node:read': 'guest',
  'node:create': 'member',
  'node:update': 'member',
  'node:delete': 'member',
  'edge:read': 'guest',
  'edge:create': 'member',
  'share:create': 'member',
  'member:manage': 'org_admin',
  'role:manage': 'org_admin',
  'workspace:manage': 'org_owner',
  // Read-only delivery-analytics aggregate (048). Gated at `member` so it can be granted/denied
  // independently of node mutation; a `guest` (share-scoped reader) is denied (FR-008, FR-015).
  'analytics:read': 'member',
};

export function can(role: Role, action: Action): boolean {
  return atLeast(role, MIN_ROLE[action]);
}
