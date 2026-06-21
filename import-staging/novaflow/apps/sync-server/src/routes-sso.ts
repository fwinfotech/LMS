import type { AuditService } from '@novaflow/audit';
import type { SessionStore } from '@novaflow/auth';
import type { Pool } from '@novaflow/database';
import {
  envelope,
  NotFoundError,
  systemClock,
  UnauthorizedError,
  ValidationFailedError,
} from '@novaflow/shared-kernel';
import {
  type Jwk,
  OidcValidator,
  SamlValidator,
  SsoCredentialResolver,
  SsoError,
  type ValidatedIdentity,
} from '@novaflow/sso';
import type { FastifyInstance } from 'fastify';

import { loadSsoConnection, PgReplayStore, PgSsoDirectory, type SsoConnectionRow } from './sso-pg';

export interface SsoRoutesDeps {
  pool: Pool;
  sessions: SessionStore;
  audit: AuditService;
  /** Session TTL in ms (matches the password path). */
  sessionTtlMs?: number;
}

const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

/** Build the right IdP validator from the connection config (SAML cert / OIDC JWKS). */
function validateAssertion(row: SsoConnectionRow, assertion: string): ValidatedIdentity {
  const config = row.config as Record<string, unknown>;
  const now = systemClock.now().getTime();
  if (row.kind === 'saml') {
    const validator = new SamlValidator({
      issuer: String(config['issuer'] ?? ''),
      audience: String(config['audience'] ?? ''),
      certificatePem: String(config['certificatePem'] ?? ''),
      now,
    });
    return validator.validate(assertion);
  }
  const validator = new OidcValidator({
    issuer: String(config['issuer'] ?? ''),
    audience: String(config['audience'] ?? ''),
    jwks: (config['jwks'] as Jwk[]) ?? [],
    ...(typeof config['expectedNonce'] === 'string' ? { expectedNonce: config['expectedNonce'] } : {}),
    now,
  });
  return validator.validate(assertion);
}

/**
 * SSO routes (057 US1, FR-001/FR-002/FR-043). SP metadata + SAML/OIDC callbacks. The callback validates
 * the IdP assertion, resolves the principal through `@novaflow/sso` (role from membership, never claims),
 * mints a STANDARD session (so downstream resolution stays unified — no parallel auth path), and audits
 * the sign-in. Every rejection is a typed auth error (401) — never a 500 (Art. IX). No session on
 * failure.
 */
export function registerSsoRoutes(app: FastifyInstance, deps: SsoRoutesDeps): void {
  const { pool, sessions, audit } = deps;
  const ttl = deps.sessionTtlMs ?? SESSION_TTL_MS;

  // GET /v1/auth/sso/:workspaceId/:conn/metadata — SP metadata for the connection (public config only).
  app.get('/v1/auth/sso/:workspaceId/:conn/metadata', async (req) => {
    const { workspaceId, conn } = req.params as { workspaceId: string; conn: string };
    const loaded = await loadSsoConnection(pool, workspaceId, conn);
    if (!loaded) throw new NotFoundError('SSO connection not found');
    const cfg = loaded.row.config as Record<string, unknown>;
    return envelope({
      workspaceId,
      connection: conn,
      kind: loaded.row.kind,
      issuer: cfg['issuer'] ?? null,
      audience: cfg['audience'] ?? null,
      enforced: loaded.row.enforced,
    });
  });

  // POST /v1/auth/sso/:workspaceId/:conn/callback — accept a SAML response or an OIDC id_token.
  app.post(
    '/v1/auth/sso/:workspaceId/:conn/callback',
    {
      schema: {
        body: {
          type: 'object',
          additionalProperties: true,
          properties: {
            SAMLResponse: { type: 'string' },
            id_token: { type: 'string' },
          },
        },
      },
    },
    async (req, reply) => {
      const { workspaceId, conn } = req.params as { workspaceId: string; conn: string };
      const body = (req.body ?? {}) as { SAMLResponse?: string; id_token?: string };

      const loaded = await loadSsoConnection(pool, workspaceId, conn);
      if (!loaded) throw new NotFoundError('SSO connection not found');

      const assertion = loaded.row.kind === 'saml' ? body.SAMLResponse : body.id_token;
      if (!assertion) {
        throw new ValidationFailedError(
          loaded.row.kind === 'saml' ? 'SAMLResponse is required' : 'id_token is required',
        );
      }

      // Validate the assertion (typed SsoError on any failure) — never a 500, no session on failure.
      let identity: ValidatedIdentity;
      try {
        identity = validateAssertion(loaded.row, assertion);
      } catch (err) {
        if (err instanceof SsoError) throw err;
        throw new UnauthorizedError('SSO assertion could not be validated', {
          reason: 'malformed',
        });
      }

      // Resolve the principal seed (role from membership; replay-defended; workspace-bound).
      const resolver = new SsoCredentialResolver(
        new PgSsoDirectory(pool),
        new PgReplayStore(pool, workspaceId),
      );
      const seed = await resolver.resolve(identity, loaded.state); // throws typed SsoError on refusal

      // Mint a STANDARD session — SSO sign-in resolves through the existing session path afterwards.
      const issued = await sessions.issue(seed.accountId, ttl);
      await audit.append({
        workspaceId,
        actorId: seed.accountId,
        action: 'auth.sso.signin',
        target: seed.accountId,
        payload: { connection: conn, kind: loaded.row.kind, role: seed.role },
      });

      reply.code(201);
      return envelope({
        token: issued.token,
        accountId: seed.accountId,
        workspaceId: seed.workspaceId,
        role: seed.role,
        kind: 'sso',
      });
    },
  );

  // GET variant of the callback (some IdPs redirect with the token as a query param).
  app.get('/v1/auth/sso/:workspaceId/:conn/callback', async (req) => {
    const { conn } = req.params as { conn: string };
    // The browser flow posts the assertion; the GET form just confirms the endpoint exists.
    return envelope({ connection: conn, hint: 'POST the SAMLResponse or id_token to this URL' });
  });
}
