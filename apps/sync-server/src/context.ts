import type { Action, Role } from '@novaflow/permissions';

/**
 * Request principal — the resolved identity + workspace + role for a request. Produced by the
 * {@link ./resolve-principal | resolvePrincipal} seam (041): a verified session or API key plus a
 * `workspace_members` role lookup. The legacy dev-header path (`x-account-id`/`x-workspace-id`/
 * `x-role`) is honored ONLY when `AUTH_DEV_HEADERS` is enabled (dev/test); production config ignores
 * those headers and resolves principals exclusively from credentials. Routes never read headers for
 * identity — they call `requirePrincipal(req)`; only how `req.principal` is produced changes.
 */
export interface Principal {
  accountId: string;
  workspaceId: string;
  role: Role;
  /** Present for API-key principals: effective action allow-list = role ∩ scopes. */
  scopes?: Action[];
  /** How this principal was resolved (for audit/diagnostics). */
  kind?: 'session' | 'api-key' | 'dev-header';
}

declare module 'fastify' {
  interface FastifyRequest {
    principal: Principal | null;
    idempotencyKey: string | null;
  }
}
