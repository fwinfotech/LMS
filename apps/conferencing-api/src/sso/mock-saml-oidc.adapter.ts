import { createHmac, timingSafeEqual } from 'node:crypto';

import { Injectable } from '@nestjs/common';
import { stableStringify } from '@repo/conferencing-domain';
import { z } from 'zod';

import type {
  IdentityProviderPort,
  SsoIdpConfig,
  VerifiedAssertion,
} from './identity-provider.port.js';

/**
 * T008 (feature 032) — the DETERMINISTIC mock IdP adapter (the LiveKit/Razorpay/calendar
 * no-live-infra decision). It verifies an HMAC over a CANONICAL JSON assertion blob — NO
 * network, NO xml-dsig, NO JWKS library — and returns typed claims, or `null` on ANY
 * verification failure (bad signature / stale freshness window / malformed / issuer
 * mismatch). It NEVER throws and NEVER performs a side effect.
 *
 * The assertion blob shape (what a test / the live mock IdP signs):
 *   {
 *     issuer, email, groups[], externalId, issuedAt (epoch seconds),
 *     signature: hex HMAC-SHA256 over stableStringify(claims) keyed by config.verificationKeyRef
 *   }
 * The signature is computed over the CLAIMS (issuer/email/groups/externalId/issuedAt) only —
 * stable regardless of key order (the webhook-signer canonical-bytes precedent) so a mutation
 * is detectable. The HMAC key is config.verificationKeyRef (the mock stands in for the cert/JWK
 * a live adapter would resolve from the ref). A live xml-dsig (SAML) / JWKS (OIDC) verifier
 * rebinds IDENTITY_PROVIDER_PORT with NO interface change — a flagged follow-up.
 */

const assertionSchema = z.object({
  issuer: z.string().min(1),
  email: z.string().email(),
  groups: z.array(z.string()).default([]),
  externalId: z.string().min(1),
  issuedAt: z.number().int(),
  signature: z.string().min(1),
});

interface SignableClaims {
  readonly issuer: string;
  readonly email: string;
  readonly groups: readonly string[];
  readonly externalId: string;
  readonly issuedAt: number;
}

/**
 * The canonical bytes the HMAC is taken over (the SAME form a signer uses). Exported so
 * tests + a mock IdP can produce a valid assertion deterministically.
 */
export function canonicalAssertionForm(claims: SignableClaims): string {
  return stableStringify({
    issuer: claims.issuer,
    email: claims.email.toLowerCase(),
    groups: [...claims.groups].sort(),
    externalId: claims.externalId,
    issuedAt: claims.issuedAt,
  });
}

/** Compute the deterministic HMAC-SHA256 signature (hex) for an assertion blob. */
export function signAssertion(claims: SignableClaims, keyRef: string): string {
  return createHmac('sha256', keyRef).update(canonicalAssertionForm(claims)).digest('hex');
}

@Injectable()
export class MockSamlOidcAdapter implements IdentityProviderPort {
  private constantTimeEqualHex(a: string, b: string): boolean {
    let ba: Buffer;
    let bb: Buffer;
    try {
      ba = Buffer.from(a, 'hex');
      bb = Buffer.from(b, 'hex');
    } catch {
      return false;
    }
    return ba.length === bb.length && ba.length > 0 && timingSafeEqual(ba, bb);
  }

  verify(input: {
    rawAssertion: unknown;
    config: SsoIdpConfig;
    maxSkewSec: number;
    now?: Date;
  }): VerifiedAssertion | null {
    // (1) Shape — malformed → null (no side-effect; the caller denies).
    const parsed = assertionSchema.safeParse(input.rawAssertion);
    if (!parsed.success) return null;
    const a = parsed.data;

    // (2) Issuer must match the connection's configured IdP issuer.
    if (a.issuer !== input.config.issuer) return null;

    // (3) Freshness window — a stale assertion (older than maxSkew, or implausibly far in
    // the future) is rejected (the replay-window discipline; a live adapter uses
    // NotBefore/NotOnOrAfter). issuedAt is epoch seconds.
    const nowSec = Math.floor((input.now ?? new Date()).getTime() / 1000);
    const skew = nowSec - a.issuedAt;
    if (skew > input.maxSkewSec || skew < -input.maxSkewSec) return null;

    // (4) Verify the HMAC over the canonical claims keyed by the connection's key ref.
    const claims: SignableClaims = {
      issuer: a.issuer,
      email: a.email,
      groups: a.groups,
      externalId: a.externalId,
      issuedAt: a.issuedAt,
    };
    const canonicalForm = canonicalAssertionForm(claims);
    const expected = createHmac('sha256', input.config.verificationKeyRef)
      .update(canonicalForm)
      .digest('hex');
    if (!this.constantTimeEqualHex(a.signature, expected)) return null;

    // Verified — return the typed, trusted claims. canonicalForm is what the PII-free
    // assertionDigest is taken over (NEVER the email/body as a payload key).
    return {
      email: a.email.toLowerCase(),
      groups: a.groups,
      externalId: a.externalId,
      canonicalForm,
    };
  }
}
