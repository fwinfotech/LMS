/**
 * Request principal. Resolved from headers as a DEV/TEST auth stand-in; real
 * WebAuthn/passkeys + SAML/OIDC/SCIM (PRD §11) are deferred and would replace
 * {@link resolvePrincipal} without changing downstream code.
 */
export interface Principal {
  accountId: string;
  workspaceId: string;
  role: string;
}

declare module 'fastify' {
  interface FastifyRequest {
    principal: Principal | null;
    idempotencyKey: string | null;
  }
}
