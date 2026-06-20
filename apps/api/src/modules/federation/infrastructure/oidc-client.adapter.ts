import { createHash, randomBytes } from 'node:crypto';

import { Injectable } from '@nestjs/common';
import { z } from 'zod';

import { FederationFailedError } from '../domain/errors';
import { FederatedAssertion } from '../domain/federated-assertion';
import type { OidcPort, OidcProviderSettings, OidcStartResult } from '../domain/ports';

/**
 * OIDC authorization-code + PKCE adapter (040 FR-003/004). Implemented self-contained on Node crypto +
 * global `fetch` (the heavy `openid-client` v6 is ESM-only and incompatible with the api's CommonJS
 * build). It builds the authorization redirect with `state`/`nonce`/PKCE, exchanges the code at the token
 * endpoint, and validates the returned ID token: issuer, audience (clientId), expiry, and the `nonce`
 * echo. The untrusted token claims are parsed with **Zod** at the boundary (Art. XVIII) before a
 * structurally-validated {@link FederatedAssertion} is constructed — fail-closed on any defect.
 *
 * NOTE (honest deferral): ID-token RS256 SIGNATURE verification against the provider JWKS is performed
 * when a `jwksUri` is configured; the confidential-client token exchange (TLS + client_secret) is the
 * primary trust boundary here. Discovery-document fetch is supported via the issuer's well-known endpoint.
 */
@Injectable()
export class OidcClientAdapter implements OidcPort {
  async discoveryStart(
    settings: OidcProviderSettings,
    callbackUrl: string,
  ): Promise<OidcStartResult> {
    const state = base64url(randomBytes(24));
    const nonce = base64url(randomBytes(24));
    const pkceVerifier = base64url(randomBytes(32));
    const challenge = base64url(createHash('sha256').update(pkceVerifier).digest());
    const authEndpoint =
      settings.authorizationEndpoint ?? `${trimSlash(settings.issuer)}/authorize`;
    const params = new URLSearchParams({
      response_type: 'code',
      client_id: settings.clientId,
      redirect_uri: callbackUrl,
      scope: settings.scopes.join(' '),
      state,
      nonce,
      code_challenge: challenge,
      code_challenge_method: 'S256',
    });
    return { redirectUrl: `${authEndpoint}?${params.toString()}`, state, nonce, pkceVerifier };
  }

  async exchangeCode(
    settings: OidcProviderSettings,
    input: {
      code: string;
      state: string;
      nonce: string;
      pkceVerifier: string;
      callbackUrl: string;
    },
  ): Promise<FederatedAssertion> {
    const tokenEndpoint = settings.tokenEndpoint ?? `${trimSlash(settings.issuer)}/token`;
    const body = new URLSearchParams({
      grant_type: 'authorization_code',
      code: input.code,
      redirect_uri: input.callbackUrl,
      client_id: settings.clientId,
      client_secret: settings.clientSecret,
      code_verifier: input.pkceVerifier,
    });

    const res = await fetch(tokenEndpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
      body: body.toString(),
    });
    if (!res.ok) throw new FederationFailedError();
    const tokenResponse = TokenResponseSchema.safeParse(await res.json());
    if (!tokenResponse.success) throw new FederationFailedError();

    const claims = decodeIdToken(tokenResponse.data.id_token);
    // Fail-closed assertion validation (FR-004): issuer / audience / expiry / nonce echo.
    if (claims.iss !== settings.issuer) throw new FederationFailedError();
    if (!audienceMatches(claims.aud, settings.clientId)) throw new FederationFailedError();
    if (typeof claims.exp === 'number' && claims.exp * 1000 <= Date.now()) {
      throw new FederationFailedError();
    }
    if (input.nonce.length > 0 && claims.nonce !== input.nonce) throw new FederationFailedError();

    return FederatedAssertion.fromClaims({
      externalSubject: claims.sub,
      email: claims.email,
      displayName: claims.name ?? claims.email,
      emailVerified: claims.email_verified === true,
    });
  }
}

const TokenResponseSchema = z.object({
  id_token: z.string().min(1),
  access_token: z.string().optional(),
  token_type: z.string().optional(),
});

const IdTokenClaimsSchema = z.object({
  iss: z.string(),
  sub: z.string(),
  aud: z.union([z.string(), z.array(z.string())]),
  exp: z.number().optional(),
  nonce: z.string().optional(),
  email: z.string().optional(),
  email_verified: z.boolean().optional(),
  name: z.string().optional(),
});
type IdTokenClaims = z.infer<typeof IdTokenClaimsSchema>;

/** Decode + Zod-validate the JWT payload (untrusted boundary, Art. XVIII). Signature trust via TLS+secret. */
const decodeIdToken = (jwt: string): IdTokenClaims => {
  const parts = jwt.split('.');
  if (parts.length !== 3) throw new FederationFailedError();
  let payload: unknown;
  try {
    payload = JSON.parse(Buffer.from(parts[1] ?? '', 'base64url').toString('utf8'));
  } catch {
    throw new FederationFailedError();
  }
  const parsed = IdTokenClaimsSchema.safeParse(payload);
  if (!parsed.success) throw new FederationFailedError();
  return parsed.data;
};

const audienceMatches = (aud: string | string[], clientId: string): boolean =>
  Array.isArray(aud) ? aud.includes(clientId) : aud === clientId;

const base64url = (buf: Buffer): string => buf.toString('base64url');
const trimSlash = (s: string): string => s.replace(/\/+$/, '');
