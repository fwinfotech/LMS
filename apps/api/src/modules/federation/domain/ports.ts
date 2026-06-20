import type { FederatedAssertion } from './federated-assertion';
import type { IdentityProviderConfig, ProviderKind } from './identity-provider-config';

// ---------------------------------------------------------------------------
// External-identity ports (OIDC / SAML). Adapters validate authenticity/replay
// at the boundary and return a structurally-validated FederatedAssertion (FR-004).
// ---------------------------------------------------------------------------

/** The plaintext, de-sealed OIDC provider config (issuer/clientId/secret/scopes). Never logged. */
export interface OidcProviderSettings {
  readonly issuer: string;
  readonly clientId: string;
  readonly clientSecret: string;
  readonly scopes: readonly string[];
  /** Optional explicit endpoints when discovery is not used (social presets supply these). */
  readonly authorizationEndpoint?: string;
  readonly tokenEndpoint?: string;
  readonly jwksUri?: string;
}

export interface OidcStartResult {
  readonly redirectUrl: string;
  readonly state: string;
  readonly nonce: string;
  readonly pkceVerifier: string;
}

export interface OidcPort {
  /** Build the authorization redirect with state/nonce/PKCE for an in-flight flow. */
  discoveryStart(settings: OidcProviderSettings, callbackUrl: string): Promise<OidcStartResult>;
  /** Exchange the returned code (validating nonce/PKCE) → a structurally-validated assertion. */
  exchangeCode(
    settings: OidcProviderSettings,
    input: {
      code: string;
      state: string;
      nonce: string;
      pkceVerifier: string;
      callbackUrl: string;
    },
  ): Promise<FederatedAssertion>;
}

/** The plaintext, de-sealed SAML provider config. Never logged. */
export interface SamlProviderSettings {
  readonly entityId: string;
  readonly ssoUrl: string;
  readonly idpCert: string;
  readonly spPrivateKey?: string;
  readonly spCert?: string;
}

export interface SamlPort {
  buildAuthnRequest(
    settings: SamlProviderSettings,
    input: { acsUrl: string; relayState: string },
  ): Promise<{ redirectUrl: string }>;
  /** Validate signature/issuer/audience/InResponseTo → a structurally-validated assertion. */
  validateResponse(
    settings: SamlProviderSettings,
    input: { samlResponse: string; expectedInResponseTo: string },
  ): Promise<FederatedAssertion>;
}

// ---------------------------------------------------------------------------
// MFA ports
// ---------------------------------------------------------------------------

export interface TotpPort {
  /** Generate a fresh base32 secret. */
  generateSecret(): string;
  /** Build the otpauth:// URI for the authenticator app. */
  otpauthUri(secret: string, accountLabel: string, issuer: string): string;
  /** Render the otpauth URI to an SVG QR for one-time display. */
  qrSvg(otpauthUri: string): Promise<string>;
  /** Verify a code against a secret at `now` within the configured skew window (pure rule, FR-009). */
  verify(secret: string, code: string, now: Date): boolean;
}

// ---------------------------------------------------------------------------
// Encryption-at-rest port (Art. V / FR-017)
// ---------------------------------------------------------------------------

export interface SecretBoxPort {
  /** Authenticated-encrypt plaintext → opaque ciphertext bytes. */
  seal(plaintext: string): Buffer;
  /** Decrypt + verify ciphertext → plaintext; throws on tamper. */
  open(ciphertext: Buffer): string;
}

// ---------------------------------------------------------------------------
// Social provider presets (FR-013)
// ---------------------------------------------------------------------------

export interface SocialProviderRegistryPort {
  /** Return the OIDC preset (with credentials from env) for a permit-listed social provider, or null. */
  presetFor(provider: 'google' | 'microsoft'): OidcProviderSettings | null;
}

// ---------------------------------------------------------------------------
// Org sign-in policy reader (resolves the 006 POLICY_CATALOG values for a tenant)
// ---------------------------------------------------------------------------

export interface SignInPolicyReaderPort {
  /** Resolve the raw policy map for a tenant (006 effective values incl. catalog defaults). */
  resolve(tenantId: string): Promise<Readonly<Record<string, string>>>;
}

// ---------------------------------------------------------------------------
// Recovery-code hashing port (single seam so the hashing primitive is swappable)
// ---------------------------------------------------------------------------

export interface RecoveryCodeHasherPort {
  hash(code: string): string;
}

// ---------------------------------------------------------------------------
// Persistence ports (Art. XII)
// ---------------------------------------------------------------------------

export interface ProviderRow {
  id: string;
  kind: ProviderKind;
  displayName: string;
  enabled: boolean;
  matchClaim: 'email' | 'subject';
  jitMode: 'disabled' | 'domain_allowlist' | 'any';
}

export interface FederationFlowRecord {
  id: string;
  tenantId: string;
  providerId: string;
  state: string;
  nonce: string | null;
  pkceVerifier: string | null;
  pendingLinkAccountId: string | null;
  pendingExternalSubject: string | null;
  expiresAt: Date;
  consumedAt: Date | null;
}

export interface CreateFlowInput {
  id: string;
  tenantId: string;
  providerId: string;
  state: string;
  nonce: string | null;
  pkceVerifier: string | null;
  expiresAt: Date;
}

export interface LinkRow {
  id: string;
  accountId: string;
  providerId: string;
  externalSubject: string;
  providerDisplayName: string;
  linkedAt: Date;
}

export interface FederationRepository {
  // provider config
  createProvider(c: IdentityProviderConfig): Promise<void>;
  saveProvider(c: IdentityProviderConfig): Promise<void>;
  findProvider(tenantId: string, providerId: string): Promise<IdentityProviderConfig | null>;
  listProviders(tenantId: string): Promise<ProviderRow[]>;

  // flows (single-use)
  createFlow(input: CreateFlowInput): Promise<void>;
  /** Atomically claim an unconsumed, unexpired flow by state (guarded updateMany). Null if not claimable. */
  claimFlow(tenantId: string, state: string, now: Date): Promise<FederationFlowRecord | null>;
  /** Stash a pending proof-of-control link on an existing flow (re-usable until proof completes). */
  setFlowPending(
    flowId: string,
    pendingLinkAccountId: string,
    pendingExternalSubject: string,
  ): Promise<void>;
  findFlowById(tenantId: string, flowId: string): Promise<FederationFlowRecord | null>;
  /** Claim a pending-proof flow by id (single-use). Null if not claimable. */
  claimFlowById(tenantId: string, flowId: string, now: Date): Promise<FederationFlowRecord | null>;
  deleteExpiredFlows(now: Date): Promise<number>;

  // identity links
  findLink(
    tenantId: string,
    providerId: string,
    externalSubject: string,
  ): Promise<{ id: string; accountId: string } | null>;
  createLink(input: {
    id: string;
    tenantId: string;
    accountId: string;
    providerId: string;
    externalSubject: string;
    linkedAt: Date;
    event: { name: string; tenantId: string; payload: Record<string, unknown>; occurredAt: Date };
  }): Promise<void>;
  listLinks(tenantId: string, accountId: string): Promise<LinkRow[]>;
  findLinkById(tenantId: string, linkId: string): Promise<LinkRow | null>;
  deleteLink(tenantId: string, accountId: string, linkId: string): Promise<boolean>;

  // account directory (read 008 account by email / id, without importing AuthService write paths)
  findAccountByEmail(
    tenantId: string,
    email: string,
  ): Promise<{ id: string; hasPassword: boolean } | null>;
  /** Whether the account currently has a usable local password (feeds the last-factor + read model). */
  accountHasPassword(tenantId: string, accountId: string): Promise<boolean>;
}

export interface MfaEnrollmentRecord {
  id: string;
  secretCiphertext: Buffer;
  confirmedAt: Date | null;
}

export interface MfaRepository {
  /** At-most-one enrollment per account; returns null if one already exists (P2002). */
  createPending(input: {
    id: string;
    tenantId: string;
    accountId: string;
    secretCiphertext: Buffer;
    createdAt: Date;
  }): Promise<boolean>;
  findEnrollment(tenantId: string, accountId: string): Promise<MfaEnrollmentRecord | null>;
  confirm(
    tenantId: string,
    accountId: string,
    now: Date,
    event: { name: string; tenantId: string; payload: Record<string, unknown>; occurredAt: Date },
  ): Promise<void>;
  removeEnrollment(
    tenantId: string,
    accountId: string,
    event: { name: string; tenantId: string; payload: Record<string, unknown>; occurredAt: Date },
  ): Promise<void>;
  /** Replace the recovery-code batch for an account (new generationId), invalidating all prior. */
  replaceRecoveryCodes(input: {
    tenantId: string;
    accountId: string;
    generationId: string;
    hashes: readonly string[];
    event: { name: string; tenantId: string; payload: Record<string, unknown>; occurredAt: Date };
  }): Promise<void>;
  /** Count of unused codes in the current (latest) generation. */
  remainingRecoveryCodes(tenantId: string, accountId: string): Promise<number>;
  /** Atomically claim an unused recovery code by hash (guarded updateMany). True iff claimed. */
  claimRecoveryCode(
    tenantId: string,
    accountId: string,
    codeHash: string,
    now: Date,
    event: { name: string; tenantId: string; payload: Record<string, unknown>; occurredAt: Date },
  ): Promise<boolean>;
}
