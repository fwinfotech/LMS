import type { Action, Role } from '@novaflow/permissions';

/**
 * Request principal — the resolved identity + workspace + role for a request. Produced by the
 * {@link ./resolve-principal | resolvePrincipal} seam (041): a verified session or API key plus a
 * `workspace_members` role lookup. The legacy dev-header path (`x-account-id`/`x-workspace-id`/
 * `x-role`) is honored ONLY when `AUTH_DEV_HEADERS` is enabled (dev/test); production config ignores
 * those headers and resolves principals exclusively from credentials. Routes never read headers for
 * identity — they call `requirePrincipal(req)`; only how `req.principal` is produced changes.
 *
 * 057 (FR-003, Art. X): a `Principal` is now ALSO resolvable via an SSO assertion — through the SAME
 * `resolvePrincipal` seam, producing the same `{ accountId, workspaceId, role }` shape, with the role
 * read from `workspace_members` (NEVER from IdP claims). Downstream routes/RBAC/audit cannot tell which
 * credential mechanism resolved the principal; `kind` is for diagnostics only and is never authority.
 */
export interface Principal {
  accountId: string;
  workspaceId: string;
  role: Role;
  /** Present for API-key principals: effective action allow-list = role ∩ scopes. */
  scopes?: Action[];
  /** How this principal was resolved (for audit/diagnostics). */
  kind?: 'session' | 'api-key' | 'dev-header' | 'sso';
}

/**
 * SCIM provisioning principal (057, FR-009). DISTINCT from a user/session {@link Principal}: it is NOT
 * a person and carries NO workspace role — it is a per-connection bearer-token identity scoped to
 * exactly ONE workspace (Art. II) whose only authority is SCIM provisioning. It never resolves as a
 * `req.principal`; the SCIM routes resolve it through the separate {@link ./resolve-scim | resolveScim}
 * seam so SCIM provisioning can never act as a logged-in member, and a logged-in member can never act
 * as a SCIM provisioner.
 */
export interface ScimPrincipal {
  /** The SCIM connection node/row id — recorded as the audit actor for SCIM-driven events (FR-015). */
  connectionId: string;
  /** The single workspace this token may read/mutate. Every SCIM op is bound to it (Art. II). */
  workspaceId: string;
  /** The default role mapped for SCIM-provisioned joiners (capped at workspace_members, never higher). */
  defaultRole: Role;
  kind: 'scim';
}

declare module 'fastify' {
  interface FastifyRequest {
    principal: Principal | null;
    idempotencyKey: string | null;
    /** 057: the SCIM-token principal for a /v1/scim/v2/* request, distinct from `principal` (FR-009). */
    scimPrincipal?: ScimPrincipal | null;
  }
}
