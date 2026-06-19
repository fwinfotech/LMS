# Quickstart: SSO, SAML & MFA

**Feature ID:** `040-sso-saml-mfa`

Demonstrates the slice end-to-end: configure an OIDC provider for an org, JIT-create on first sign-in,
link on second, refuse a local-account takeover until proof-of-control, enroll TOTP + recovery codes,
enforce SSO-required and MFA-required, and prove cross-org provider isolation.

## Prerequisites
- A running `apps/api` against local Postgres (see the run-full-stack-locally memory).
- Two demo organizations (006) and an org-admin in one (008). A mock OIDC provider is fine — the tests use
  a stubbed `OidcPort`/`SamlPort` so no real IdP is required.

## Run the tests for this slice
```bash
# from the repo root
pnpm --filter @repo/api test -- federation
# or run the whole gate
pnpm gate
```
The integration suites (`apps/api/src/modules/federation/federation.integration.test.ts`,
`mfa.integration.test.ts`) and the invariant suites (`no-cross-tenant-federation.invariant.test.ts`,
`link-after-proof.invariant.test.ts`, `last-factor.invariant.test.ts`) run against `TEST_DATABASE_URL`
and are skipped when no test DB is configured.

## Demo over HTTP
Set `X-Org-Id` for the public federation flows and `Authorization: Bearer <accessToken>` for
authenticated MFA/identity routes, as usual.

1. **Configure an OIDC provider** (org-admin):
   ```
   POST /v1/organizations/{orgId}/identity-providers
   { "kind": "oidc", "displayName": "Acme University", "config": {...}, "matchClaim": "email",
     "jitMode": "domain_allowlist", "jitEmailDomains": ["acme.edu"] }
   → 201 { "id": "<providerId>" }
   ```
2. **First federated sign-in → JIT create** (new member at `alice@acme.edu`):
   ```
   POST /v1/auth/federation/{providerId}/start  → 200 { "redirectUrl": "..." }
   POST /v1/auth/federation/{providerId}/callback  { "code": "...", "state": "..." }
   → 200 { accessToken, refreshToken }   # Account JIT-created at role learner, link bound
   ```
3. **Second sign-in → link, no duplicate**: repeat the callback for the same `externalSubject`
   → 200 token pair reaching the **same** account; `GET /v1/auth/identities` shows one link, 0 duplicates.
4. **Enroll a second factor**:
   ```
   POST /v1/auth/mfa/enroll   (Idempotency-Key)  → 200 { otpauthUri, qrSvg }   # pending
   POST /v1/auth/mfa/confirm  { "code": "<from authenticator>" }
   → 200 { "recoveryCodes": ["...", ...] }   # shown exactly once; MFA now active
   ```
5. **Sign in with the second factor, then a recovery code**:
   ```
   POST /v1/auth/mfa/challenge { "code": "<current TOTP>" }       → 200 token pair
   POST /v1/auth/mfa/challenge { "code": "<one recovery code>" }  → 200 token pair
   GET  /v1/auth/mfa/recovery-codes  → 200 { "remaining": 9 }     # dropped by one
   ```
6. **Enable SSO-required** (org-admin, via 006 policies) and watch the password path refuse:
   ```
   PUT /v1/organizations/{orgId}/policies/ssoRequired  { "value": "true" }
   POST /v1/auth/login { email, password }  → 403 (directed to the provider)
   ```
7. **Enable MFA-required** and observe the grace window:
   ```
   PUT /v1/organizations/{orgId}/policies/mfaRequired  { "value": "true" }   # default 7-day enrollment grace
   # a member without MFA can act until the window closes, then protected actions are blocked until enroll
   ```

## Negative paths
- **Local-account takeover blocked**: a provider asserts `bob@acme.edu` which already has a *password*
  account → callback returns `409 PROOF_REQUIRED` and **no session**; only after
  `POST /v1/auth/federation/link/confirm` with Bob's password does the link bind and a session issue
  (FR-006, `link-after-proof` invariant).
- **JIT disabled**: with `jitMode: domain_allowlist` and an empty `jitEmailDomains` (or a non-matching
  domain) → callback returns `403 JIT_NOT_ALLOWED`, no account created (FR-015).
- **Tampered/replayed assertion**: a callback with a bad signature, expired assertion, or a re-used
  `state` (consumed `FederationFlow`) → `401 FEDERATION_FAILED`, 0 sessions (FR-004, SC-003).
- **Recovery-code reuse**: re-sending a spent recovery code to `challenge` → `401 INVALID_MFA_CODE`, never
  succeeds (SC-004).
- **Minor without consent**: a JIT sign-in for an unconsented minor → `403 CONSENT_REQUIRED`, no usable
  session (Art. VI).
- **Last-factor guard**: `DELETE /v1/auth/identities/{linkId}` removing the member's only sign-in method,
  or `DELETE /v1/auth/mfa` while the org requires MFA with no other factor → `409 LAST_FACTOR` (SC-008).

## Tenant-isolation check
As the admin of **org B**, `GET /v1/organizations/{orgB}/identity-providers` never shows org A's provider,
and a callback to org A's `{providerId}` under org B's `X-Org-Id` is refused — 0 cross-org provider
visibility or sign-ins (`no-cross-tenant-federation` invariant, SC-006).
