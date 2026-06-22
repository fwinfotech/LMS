import { createPublicKey, createVerify, type JsonWebKey } from 'node:crypto';

import { SsoError } from './errors';
import type { IdpValidator, ValidatedIdentity } from './ports';

/** A JWK (RSA public key) as published on an IdP's JWKS endpoint. */
export interface Jwk {
  kty: string;
  n: string;
  e: string;
  kid?: string;
  alg?: string;
  use?: string;
}

export interface OidcConfig {
  /** The expected `iss` claim (the IdP issuer). */
  issuer: string;
  /** The expected `aud` claim (this app's OIDC client id). */
  audience: string;
  /** The IdP's signing keys (from the JWKS endpoint). */
  jwks: Jwk[];
  /** The nonce this app sent in the auth request, bound to the user's pending login. */
  expectedNonce?: string;
  /** Clock skew tolerance in seconds (default 60). */
  clockSkewSec?: number;
  /** Current time (epoch ms) — injected for deterministic tests. */
  now?: number;
}

const b64urlToBuffer = (s: string): Buffer => {
  const pad = s.length % 4 === 0 ? '' : '='.repeat(4 - (s.length % 4));
  return Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/') + pad, 'base64');
};

const b64urlToJson = (s: string): Record<string, unknown> => {
  try {
    return JSON.parse(b64urlToBuffer(s).toString('utf8')) as Record<string, unknown>;
  } catch {
    throw new SsoError('malformed', 'ID token segment is not valid base64url JSON');
  }
};

/** Build a Node KeyObject from an RSA JWK so we can verify with the built-in crypto module. */
function jwkToPublicKey(jwk: Jwk): ReturnType<typeof createPublicKey> {
  return createPublicKey({ key: jwk as unknown as JsonWebKey, format: 'jwk' });
}

/**
 * Validate an OIDC ID token (057, FR-002): three-segment JWT, RS256 signature verified against a JWKS
 * key (matched by `kid` when present), with issuer / audience / nonce / expiry all checked. Any failure
 * throws a typed {@link SsoError} — a forged signature, wrong issuer/audience, replayed nonce, or
 * expired token never yields a {@link ValidatedIdentity}.
 */
export function validateIdToken(idToken: string, config: OidcConfig): ValidatedIdentity {
  const parts = idToken.split('.');
  if (parts.length !== 3) throw new SsoError('malformed', 'ID token is not a JWT');
  const [headerB64, payloadB64, sigB64] = parts as [string, string, string];

  const header = b64urlToJson(headerB64);
  const alg = header['alg'];
  if (alg !== 'RS256') throw new SsoError('malformed', `Unsupported alg '${String(alg)}' (RS256 only)`);
  const kid = typeof header['kid'] === 'string' ? (header['kid'] as string) : undefined;

  // Select the signing key: by kid when present, else the sole/first RSA key.
  const candidates = config.jwks.filter((k) => k.kty === 'RSA' && (!kid || !k.kid || k.kid === kid));
  if (candidates.length === 0) throw new SsoError('invalid_signature', 'No matching JWKS key');

  const signingInput = `${headerB64}.${payloadB64}`;
  const signature = b64urlToBuffer(sigB64);
  const verified = candidates.some((jwk) => {
    try {
      const verifier = createVerify('RSA-SHA256');
      verifier.update(signingInput);
      verifier.end();
      return verifier.verify(jwkToPublicKey(jwk), signature);
    } catch {
      return false;
    }
  });
  if (!verified) throw new SsoError('invalid_signature', 'ID token signature does not verify');

  const payload = b64urlToJson(payloadB64);
  if (payload['iss'] !== config.issuer) throw new SsoError('invalid_issuer', 'ID token issuer mismatch');

  const aud = payload['aud'];
  const audOk = Array.isArray(aud) ? aud.includes(config.audience) : aud === config.audience;
  if (!audOk) throw new SsoError('invalid_audience', 'ID token audience mismatch');

  if (config.expectedNonce !== undefined && payload['nonce'] !== config.expectedNonce) {
    throw new SsoError('invalid_nonce', 'ID token nonce mismatch (possible replay)');
  }

  const now = config.now ?? Date.now();
  const skewMs = (config.clockSkewSec ?? 60) * 1000;
  const exp = typeof payload['exp'] === 'number' ? (payload['exp'] as number) : undefined;
  if (exp === undefined) throw new SsoError('malformed', 'ID token has no exp');
  if (now > exp * 1000 + skewMs) throw new SsoError('expired', 'ID token is expired');

  const sub = payload['sub'];
  if (typeof sub !== 'string' || sub.length === 0) throw new SsoError('malformed', 'ID token has no sub');

  // The assertion id for replay defence: prefer jti, else (iss, sub, iat) so a re-presented token with
  // the same issuance instant collapses to one replay key.
  const jti = typeof payload['jti'] === 'string' ? (payload['jti'] as string) : `${config.issuer}|${sub}|${String(payload['iat'] ?? exp)}`;

  return {
    issuer: config.issuer,
    subject: sub,
    assertionId: jti,
    ...(typeof payload['email'] === 'string' ? { email: payload['email'] as string } : {}),
    expiresAt: exp * 1000,
    claims: payload,
  };
}

/** An {@link IdpValidator} adapter for OIDC ID tokens (the assertion string IS the raw JWT). */
export class OidcValidator implements IdpValidator {
  constructor(private readonly config: OidcConfig) {}
  validate(assertion: string): ValidatedIdentity {
    return validateIdToken(assertion, this.config);
  }
}
