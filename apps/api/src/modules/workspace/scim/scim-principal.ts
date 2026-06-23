import type { Role } from '@repo/permissions';

/** A SCIM-token principal (057 T017) — distinct from a user/session principal; scoped to one workspace. */
export interface ScimPrincipal {
  connectionId: string;
  workspaceId: string;
  defaultRole: Role;
  kind: 'scim';
}
