/**
 * T006 (feature 032) — the IdentityProviderPort boundary (FR-001). SAML 2.0 / OIDC
 * assertion verification sits BEHIND this port; tonight a deterministic
 * MockSamlOidcAdapter (HMAC over a canonical JSON blob — no network, no xml-dsig,
 * no JWKS library) fills it. A live xml-dsig (SAML) / JWKS (OIDC) verifier rebinds
 * IDENTITY_PROVIDER_PORT with NO interface change (the LiveKit/Razorpay/calendar
 * adapter-bounded precedent; a flagged follow-up).
 *
 * The port verifies a RAW provider blob against a connection's `idpConfig` and either
 * returns the typed, trusted claims (email + groups + the stable externalId) or `null`
 * on any verification failure (bad signature / stale freshness window / malformed). It
 * NEVER throws and NEVER performs a side effect — the SsoLoginService maps `null` to
 * `sso.login_denied` with no account/membership side-effect (FR-001).
 */

/** The typed, trusted claims an IdP assertion yields once verified. */
export interface VerifiedAssertion {
  /** The asserted subject email (lowercased by the adapter). */
  readonly email: string;
  /** The IdP group/role claims (each is matched against the connection's group mappings). */
  readonly groups: readonly string[];
  /** The IdP's stable subject identifier — the SCIM/provisioning natural key. */
  readonly externalId: string;
  /**
   * The canonical bytes the digest is taken over — a sha256 of THIS (never the body)
   * is recorded as the PII-free `assertionDigest` on the append-only SsoLoginEvent.
   */
  readonly canonicalForm: string;
}

/** The non-secret per-connection IdP config the port verifies an assertion against. */
export interface SsoIdpConfig {
  /** The IdP issuer (entityId / OIDC issuer) the assertion must match. */
  readonly issuer: string;
  /**
   * A REFERENCE to the verifying material (a cert fingerprint / JWKS key id). The mock
   * uses it as the HMAC key; a live adapter resolves the real cert/JWK from it. NEVER a
   * private key or secret in clear.
   */
  readonly verificationKeyRef: string;
}

export interface IdentityProviderPort {
  /**
   * Verify a raw provider assertion blob against the connection's IdP config and the
   * freshness window. Returns the typed claims, or `null` on ANY verification failure
   * (the caller treats `null` as a denial with no side-effect). NEVER throws.
   */
  verify(input: {
    readonly rawAssertion: unknown;
    readonly config: SsoIdpConfig;
    readonly maxSkewSec: number;
    readonly now?: Date;
  }): VerifiedAssertion | null;
}

/** DI token for the IdentityProviderPort (bound to MockSamlOidcAdapter tonight). */
export const IDENTITY_PROVIDER_PORT = Symbol('IDENTITY_PROVIDER_PORT');
