import { Body, Controller, Get, HttpCode, Inject, Param, Post, UseFilters, VERSION_NEUTRAL } from '@nestjs/common';
import type { SessionStore } from '@repo/auth';
import type { Pool } from '@repo/novaflow-database';
import { envelope, NotFoundError, systemClock, UnauthorizedError, ValidationFailedError } from '@repo/novaflow-shared-kernel';
import { type Jwk, OidcValidator, SamlValidator, SsoCredentialResolver, SsoError, type ValidatedIdentity } from '@repo/sso';

import type { AuditPort } from '../shared/audit-port';
import { WorkspaceExceptionFilter } from '../shared/workspace-exception.filter';
import { AUDIT_PORT, NOVAFLOW_POOL, WORKSPACE_SESSIONS } from '../workspace.tokens';
import { loadSsoConnection, PgReplayStore, PgSsoDirectory, type SsoConnectionRow } from './sso-pg';

const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

/** Build the right IdP validator from the connection config (SAML cert / OIDC JWKS). */
function validateAssertion(row: SsoConnectionRow, assertion: string): ValidatedIdentity {
  const config = row.config as Record<string, unknown>;
  const now = systemClock.now().getTime();
  if (row.kind === 'saml') {
    return new SamlValidator({
      issuer: String(config['issuer'] ?? ''),
      audience: String(config['audience'] ?? ''),
      certificatePem: String(config['certificatePem'] ?? ''),
      now,
    }).validate(assertion);
  }
  return new OidcValidator({
    issuer: String(config['issuer'] ?? ''),
    audience: String(config['audience'] ?? ''),
    jwks: (config['jwks'] as Jwk[]) ?? [],
    ...(typeof config['expectedNonce'] === 'string' ? { expectedNonce: config['expectedNonce'] } : {}),
    now,
  }).validate(assertion);
}

/**
 * SSO routes (057 US1), ported from `routes-sso.ts`. INTENTIONALLY PUBLIC (no WorkspacePrincipalGuard): the
 * callback is the thing that mints the session. It validates the IdP assertion, resolves the principal
 * through @repo/sso (role from MEMBERSHIP, never claims), mints a STANDARD session (unified downstream
 * auth), and audits the sign-in. Every rejection is a typed auth error (401/422/404) — never a 500, no
 * session on failure. The exception filter still applies.
 */
@Controller({ version: VERSION_NEUTRAL })
@UseFilters(WorkspaceExceptionFilter)
export class SsoController {
  constructor(
    @Inject(NOVAFLOW_POOL) private readonly pool: Pool,
    @Inject(WORKSPACE_SESSIONS) private readonly sessions: SessionStore,
    @Inject(AUDIT_PORT) private readonly audit: AuditPort,
  ) {}

  @Get('v1/auth/sso/:workspaceId/:conn/metadata')
  async metadata(@Param('workspaceId') workspaceId: string, @Param('conn') conn: string) {
    const loaded = await loadSsoConnection(this.pool, workspaceId, conn);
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
  }

  @Post('v1/auth/sso/:workspaceId/:conn/callback')
  @HttpCode(201)
  async callback(
    @Param('workspaceId') workspaceId: string,
    @Param('conn') conn: string,
    @Body() body: { SAMLResponse?: string; id_token?: string },
  ) {
    const loaded = await loadSsoConnection(this.pool, workspaceId, conn);
    if (!loaded) throw new NotFoundError('SSO connection not found');

    const assertion = loaded.row.kind === 'saml' ? body?.SAMLResponse : body?.id_token;
    if (!assertion) {
      throw new ValidationFailedError(loaded.row.kind === 'saml' ? 'SAMLResponse is required' : 'id_token is required');
    }

    let identity: ValidatedIdentity;
    try {
      identity = validateAssertion(loaded.row, assertion);
    } catch (err) {
      if (err instanceof SsoError) throw err;
      throw new UnauthorizedError('SSO assertion could not be validated', { reason: 'malformed' });
    }

    const resolver = new SsoCredentialResolver(new PgSsoDirectory(this.pool), new PgReplayStore(this.pool, workspaceId));
    const seed = await resolver.resolve(identity, loaded.state); // typed SsoError on refusal
    const issued = await this.sessions.issue(seed.accountId, SESSION_TTL_MS);
    await this.audit.append(this.pool, {
      workspaceId,
      actorId: seed.accountId,
      action: 'auth.sso.signin',
      target: seed.accountId,
      payload: { connection: conn, kind: loaded.row.kind, role: seed.role },
    });
    return envelope({ token: issued.token, accountId: seed.accountId, workspaceId: seed.workspaceId, role: seed.role, kind: 'sso' });
  }

  @Get('v1/auth/sso/:workspaceId/:conn/callback')
  async callbackStub(@Param('conn') conn: string) {
    return envelope({ connection: conn, hint: 'POST the SAMLResponse or id_token to this URL' });
  }
}
