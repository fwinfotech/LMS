# Contracts: SSO, SAML & MFA — REST routes

**Feature ID:** `040-sso-saml-mfa`

All routes are versioned under `/v1`. OpenAPI 3.1 is the source of truth; `@repo/api-client` is
regenerated. Typed error envelope `{ code, message, correlationId, ... }`. Tenant-scoped public flows
require the `X-Org-Id` organization-context header (→ **422** if absent), resolved via the 006
`tenantContextMiddleware` / `@CurrentTenantId()`. Authenticated routes use the 008 `JwtAuthGuard` +
`@CurrentUser`. Untrusted IdP callback bodies are validated with **Zod** at the boundary (Art. XVIII)
before the application layer. OpenAPI tags: `federation`, `mfa`.

## Admin — identity-provider configuration (JWT; org-admin; resource-scoped)

| Method | Path | Body | Success | Typed errors |
|---|---|---|---|---|
| GET | `/v1/organizations/{orgId}/identity-providers` | — | list of `{ id, kind, displayName, enabled, matchClaim, jitMode }` (no secrets) | 401; 403 `FORBIDDEN` (cross-tenant/rank) |
| POST | `/v1/organizations/{orgId}/identity-providers` | `{ kind, displayName, config, matchClaim, jitMode, jitEmailDomains[] }` | 201 `{ id }`; `@Audit('federation.provider_configured')` | 403; 422 invalid/unvalidatable config or unknown kind |
| PATCH | `/v1/organizations/{orgId}/identity-providers/{providerId}` | partial config / `{ enabled }` | 200; `@Audit('federation.provider_configured')` | 403; 404 `PROVIDER_NOT_FOUND`; 422 validation |
| DELETE | `/v1/organizations/{orgId}/identity-providers/{providerId}` | — | 204 (soft-delete) | 403; 404 `PROVIDER_NOT_FOUND` |

`config` is write-only and never reflected back (FR-017). Provider validation (OIDC discovery reachable /
SAML metadata parseable) runs before the config is usable (FR-001).

**SSO-required / MFA-required / permitted-social / JIT-domains / grace windows** are set through the
existing 006 endpoint `PUT /v1/organizations/{orgId}/policies/{key}` over the new `POLICY_CATALOG` keys
(`ssoRequired`, `mfaRequired`, `permittedSocial`, `jitEmailDomains`, `ssoGracePeriodDays`,
`mfaEnrollmentGraceDays`); out-of-bounds → 422 `POLICY_OUT_OF_BOUNDS`; `@Audit` via 006. No new endpoint.

## Federated sign-in (public, rate-limited; `X-Org-Id` required)

| Method | Path | Rate | Body | Success | Typed errors |
|---|---|---|---|---|---|
| POST | `/v1/auth/federation/{providerId}/start` | 20/60s | — | 200 `{ redirectUrl }` (creates a single-use `FederationFlow`) | 404 `PROVIDER_NOT_FOUND`/disabled; 403 `SOCIAL_NOT_PERMITTED`; 422 missing org |
| POST | `/v1/auth/federation/{providerId}/callback` | 20/60s | OIDC `{ code, state }` | 200 token pair (session issued); JIT-creates or links | 401 `FEDERATION_FAILED` (generic — failed/cancelled/expired/replayed/tampered); 403 `CONSENT_REQUIRED` (minor); 403 `JIT_NOT_ALLOWED`; 409 `PROOF_REQUIRED` (local-account match) |
| POST | `/v1/auth/saml/{providerId}/acs` | 20/60s | SAML `{ SAMLResponse, RelayState }` | 200 token pair | same as OIDC callback |
| POST | `/v1/auth/federation/link/confirm` | 10/60s | `{ flowId, email, password }` (proof-of-control) | 200 token pair; binds the pending `FederatedIdentityLink` | 401 `INVALID_CREDENTIALS`; 409 `INVALID_STATE` (flow expired/consumed) |

`FEDERATION_FAILED` is deliberately generic and reveals nothing beyond a refusal (FR-004). The callback is
made replay-safe by the single-use `FederationFlow`, so **no `Idempotency-Key`** is needed on it.

## Second factor — MFA (JWT required)

| Method | Path | Rate | Body | Success | Typed errors |
|---|---|---|---|---|---|
| POST | `/v1/auth/mfa/enroll` | — | — (Idempotency-Key) | 200 `{ otpauthUri, qrSvg }` (pending, unconfirmed) | 409 `MFA_ALREADY_ENROLLED` |
| POST | `/v1/auth/mfa/confirm` | 10/60s | `{ code }` (Idempotency-Key) | 200 `{ recoveryCodes[] }` (shown exactly once; MFA now active) | 401 `INVALID_MFA_CODE`; 409 `MFA_NOT_PENDING` |
| POST | `/v1/auth/mfa/challenge` | 10/60s | `{ code }` *(code or recovery code)* | 200 token pair (completes a sign-in awaiting the second factor) | 401 `INVALID_MFA_CODE` |
| DELETE | `/v1/auth/mfa` | — | — | 204 (MFA removed; recovery codes invalidated) | 409 `LAST_FACTOR` (would remove last sign-in method while org requires MFA / no other factor) |
| POST | `/v1/auth/mfa/recovery-codes/regenerate` | 5/60s | — (Idempotency-Key) | 200 `{ recoveryCodes[] }` (new set; all prior invalidated) | 409 `MFA_NOT_ACTIVE` |
| GET | `/v1/auth/mfa/recovery-codes` | — | — | 200 `{ remaining }` (count only — never the codes) | 401 |

A recovery code used in `challenge` is consumed single-use and `remaining` drops by one (FR-010, SC-004).

## Self identity management (JWT required)

| Method | Path | Body | Success | Typed errors |
|---|---|---|---|---|
| GET | `/v1/auth/identities` | — | 200 `MyIdentities` `{ links[], hasPassword, mfaActive }` | 401 |
| DELETE | `/v1/auth/identities/{linkId}` | — | 204; `@Audit('federation.identity_unlinked')` | 401; 404 `LINK_NOT_FOUND`; 409 `LAST_FACTOR` (cannot remove last sign-in method) |

## Error-code → kind → status mapping
- `FEDERATION_FAILED`, `INVALID_MFA_CODE`, `INVALID_CREDENTIALS` → unauthorized → **401**
- `CONSENT_REQUIRED`, `JIT_NOT_ALLOWED`, `SOCIAL_NOT_PERMITTED`, `FORBIDDEN` → forbidden → **403**
- `PROOF_REQUIRED`, `INVALID_STATE`, `MFA_ALREADY_ENROLLED`, `MFA_NOT_PENDING`, `MFA_NOT_ACTIVE`,
  `LAST_FACTOR` → invalid-state → **409**
- `PROVIDER_NOT_FOUND`, `LINK_NOT_FOUND` → not_found → **404**
- validation / unknown kind / `POLICY_OUT_OF_BOUNDS` / missing `X-Org-Id` → **422**

## Internal (non-HTTP) contracts
- **`SignInPolicyService.evaluate(tenantId, accountId, context)`** — consulted on protected requests and at
  sign-in; resolves the `SignInPolicy` from `POLICY_CATALOG` and enforces SSO-required (refuse the
  password path → 403, direct to the provider) and MFA-required + grace-window (block protected actions
  after the enrollment window). The federated/password sign-in paths both consult it.
- **Ports (Art. XII):** `OidcPort` (`discoveryStart`, `exchangeCode`), `SamlPort` (`buildAuthnRequest`,
  `validateResponse`), `TotpPort` (`generateSecret`, `verify`), `SecretBoxPort` (`seal`/`open` for at-rest
  secrets/seeds), `SocialProviderRegistry` (Google/Microsoft OIDC presets). All bound to infrastructure
  adapters by DI token, mirroring 008's `TOKEN_SERVICE`/`PASSWORD_HASHER` pattern.
- **Events:** `IdentityProviderConfigured`, `FederatedSignIn`, `IdentityLinked`, `IdentityUnlinked`,
  `MfaEnrolled`, `MfaRemoved`, `RecoveryCodesRegenerated`, `RecoveryCodeUsed`, `SignInPolicyChanged` —
  appended to the 003 outbox in the write tx (single owner), consumed by audit (025)/notifications.
- **Config:** `SecretBoxPort` key from env/KMS; OIDC/SAML callback base URL; `FederationFlow` TTL (10 min);
  TOTP step (30s)/skew (±1); recovery-code set size (10).

## Deferred (not in this release)
WebAuthn/passkey enrollment routes; IdP-initiated SAML (unsolicited ACS); a step-up re-authentication
endpoint; SCIM/directory deprovisioning; additional social providers beyond Google/Microsoft. (inferred)
