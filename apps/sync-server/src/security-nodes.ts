/**
 * Security-critical node types (041). `ApiKey` and `Invitation` nodes carry credential-equivalent
 * state — a key's digest/role/scopes/revoked flag, an invite's role/status/tokenDigest. They are
 * modeled as graph nodes (Art. I) but MUST NOT be reachable through the generic node/query routes
 * (`/v1/nodes/*`, `/v1/query`): those are gated only on `node:*` (min role `member`) with no type
 * guard, so without this allow-list a member could PATCH a revoked key back to life, raise its
 * role/scopes, un-consume an invite, or even just enumerate digests via `node:read`.
 *
 * These nodes are managed EXCLUSIVELY through their dedicated, role-capped routes:
 *   - ApiKey      → /v1/workspaces/:id/api-keys (member:manage, role cap)
 *   - Invitation  → /v1/workspaces/:id/invites + /v1/invites/:token/accept
 *
 * Defeating CRITICAL-2: privilege-escalation / revocation-bypass via the generic node routes.
 */
export const SECURITY_NODE_TYPES: ReadonlySet<string> = new Set(['ApiKey', 'Invitation']);

/** True when a node type is a security-critical type that the generic node/query routes must refuse. */
export function isSecurityNodeType(type: string): boolean {
  return SECURITY_NODE_TYPES.has(type);
}
