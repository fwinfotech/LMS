# Implementation Plan: SSO, SAML & MFA

**Feature ID:** `040-sso-saml-mfa`
**Inputs:** `speckit-prompts/040-sso-saml-mfa/plan.md` · spec: `specs/040-sso-saml-mfa/spec.md`

> Implement per `.specify/memory/constitution.md`. Run the **Constitution Check** before Phase 0 research
> and re-check after Phase 1 design (record any deviation in Complexity Tracking).

Extends the built `apps/api/src/modules/auth` (008 — `AuthService`, `Account` aggregate,
`Session`/refresh-token-family rotation + reuse-detection, `JwtAuthGuard`, `PolicyService`) and
`apps/api/src/modules/tenants` (006 — `POLICY_CATALOG` / `validatePolicy`, `@CurrentTenantId()` /
`tenantContextMiddleware`). It completes the MFA/TOTP + recovery codes that 008 deferred (008 FR-004/005)
and adds per-organization federated identity (OIDC + SAML), JIT account creation, identity linking,
social login (Google/Microsoft), and the SSO-required / MFA-required organization sign-in policies.

## Technical Context (fill all nine)

- **Language/Version:** TypeScript 5.9 strict (Node.js 24 LTS). *(Sign-in / MFA-enrollment / admin
  IdP-config UI lands later in the web/admin surface; no UI is built in this slice — see frontend note.)*
- **Primary Dependencies:** NestJS 11, Prisma 7 (`@prisma/adapter-pg`), `@nestjs/swagger`;
  `@repo/shared-kernel` (`AggregateRoot`/`DomainEvent`, `Clock`/`IdGenerator`, typed-error taxonomy
  `ForbiddenError`/`InvalidStateTransitionError`/`NotFoundError`, `AuditRecordPort`), `@repo/jobs`
  (`appendToOutbox`). New adapters wrap: `openid-client` (OIDC discovery/authorization-code + PKCE for
  the delegated-login providers and Google/Microsoft social), `@node-saml/node-saml` (SAML 2.0 SP —
  AuthnRequest + signed-assertion validation) and `otplib` (TOTP RFC 6238) + `qrcode` (enrollment otpauth
  URI). **Zod** validates the untrusted IdP callback payloads at the boundary (Art. XVIII). Consumes the
  008 `AuthService` (session issuance, `Account`), the 008 `PolicyService`, the 006 `POLICY_CATALOG`, and
  the 009 `ConsentService.isGranted` for the minor guardian-consent gate. Secret material (OIDC client
  secrets, SAML SP private key, TOTP seeds) is encrypted-at-rest via a new `SecretBoxPort`.
- **Storage:** PostgreSQL — new models `IdentityProviderConfig` (per-org OIDC/SAML config, secrets in
  protected form), `FederatedIdentityLink` (account ↔ external subject), `MfaEnrollment` (TOTP secret +
  confirmed flag, 1:1 with account), `RecoveryCode` (single-use hashed backup codes), `FederationFlow`
  (short-lived CSRF/`state`/`nonce`/PKCE + pending-link record for replay defence and proof-of-control).
  Organization SSO-required / MFA-required / permitted-social / JIT-domain-allow-list / grace-window
  settings are new keys in the 006 `POLICY_CATALOG` (no new policy table). `MfaEnrollment` secret and the
  OIDC/SAML secrets are stored only ciphertext. Outbox reused from 003 to publish federation/MFA events.
  Hot lookups: link by `(tenant_id, provider_id, external_subject)`, enrollment by `(tenant_id,
  account_id)`. No raw SQL needed (single-row indexed lookups + a `FederationFlow` claim that uses Prisma
  `updateMany` with a `consumedAt: null` guard for single-use).
- **Testing:** Vitest — unit (`TotpVerifier` window/skew + `RecoveryCode` hash/single-use,
  `SignInPolicy` resolution + grace-window math, `FederatedAssertion` validation rejects
  failed/expired/replayed), integration (Prisma repos; OIDC/SAML callback → JIT create vs link-after-proof
  vs refuse; MFA enroll→confirm→challenge→recovery-code; SSO-required refuses the password path;
  MFA-required grace-window enforcement; CrossOrg provider invisibility), invariant
  (`no-cross-tenant-federation.invariant.test.ts` — a provider/link is never reachable cross-org;
  `link-after-proof.invariant.test.ts` — a provider-asserted email never silently takes over a local
  account; `last-factor.invariant.test.ts` — a member cannot remove their last sign-in method). Contract
  coverage via the shared OpenAPI emit + regenerated `@repo/api-client`.
- **Target Platform:** api (NestJS `modules/federation`, extending `modules/auth`).
- **Project Type:** SpecKit "Web application" structure; this slice touches `apps/api` only
  (+ `packages/database` schema). Sign-in/MFA/IdP-admin UI ships later on the web/admin surface.
- **Performance Goals:** OIDC/SAML callback → session issued p95 < 600ms (excl. external IdP round-trip);
  TOTP verification p95 < 50ms; sign-in policy resolution added to the auth path p95 < 10ms;
  SSO/MFA-required policy change effective at the next authentication boundary (SC-005, re-evaluated per
  request).
- **Constraints:** tenant isolation (IV) — every `IdentityProviderConfig`/`FederatedIdentityLink`/
  `MfaEnrollment`/`RecoveryCode`/`FederationFlow` carries `tenant_id` and is filtered by tenant; a
  provider is never visible/usable cross-org (SC-006). Consent gate (VI) — federated/social sign-in for a
  minor is refused fail-closed unless the org guardian-consent state (009) is satisfied; provider attribute
  sharing is consent-gated. Security (V) — fail-closed assertion validation (signature/issuer/audience/
  `state`/`nonce`/expiry/replay), link-after-proof against account takeover, rate-limit IdP callbacks +
  TOTP + recovery-code attempts (reuses 008's `@RateLimit`), no secrets/seeds/recovery-codes ever logged
  or returned after single display, encryption-at-rest for all secret material (`SecretBoxPort`). Append-
  only hash-chained audit (II/IX) for every provider/link/MFA/policy change. Idempotency-Key (X) on the
  non-idempotent enrollment/regenerate POSTs; typed errors 403 (consent / SSO-required-blocks-password) /
  409 (invalid state — already-enrolled, last-factor-removal, proof-required) / 422 (validation / unknown
  provider) / 404 (provider/link not found). `/v1`; timestamps stored UTC.
- **Scale/Scope:** tens of thousands of accounts per org; a handful of providers per org (1 enterprise
  SAML + OIDC + 2 social at most); MFA enrollment for a meaningful minority; sign-in traffic bursty;
  `FederationFlow` rows are short-lived (10-min TTL, swept).

## Constitution Check

- [x] Gate 1 (pre-research): no violations. V — federated session issuance reuses 008's rotation +
      reuse-detection `Session`; assertion validation is fail-closed; callbacks/TOTP/recovery-code attempts
      are rate-limited; link-after-proof closes the takeover hole; all secrets encrypted-at-rest and never
      logged. IV — every new record carries `tenant_id`; provider resolution is keyed by the explicit
      `@CurrentTenantId()`. VI — minor sign-in consent-gated via `ConsentService.isGranted`; attribute
      sharing consent-gated. XII — assertion/TOTP/recovery rules in the domain; thin controllers; OIDC/
      SAML/TOTP behind ports. XVIII — Zod validates untrusted IdP callbacks at the boundary. X — typed
      errors, Idempotency-Key on enroll/regenerate, `/v1`. II/IX — append-only audit; soft-delete default.
      XIV — federation/MFA events single-owner via the 003 outbox.
- [x] Gate 2 (post-design): re-checked. Deviations (org sign-in policy folded into the 006
      `POLICY_CATALOG` rather than a new aggregate; IdP-initiated SAML out of scope; per-org SAML SP key vs
      a single platform SP key; social providers limited to Google/Microsoft at launch; no UI in this
      slice) are recorded in Complexity Tracking — all are scope reductions or justified simplifications,
      not constitution violations. The MFA/recovery-code that 008 deferred (008 FR-004/005) is completed
      here.

## Design notes

- **data-model.md:** `IdentityProviderConfig` (id, tenantId, kind `oidc`|`saml`, displayName, enabled,
  encrypted config blob, `matchClaim`, `jitMode`, `jitEmailDomains[]`), `FederatedIdentityLink`
  (account ↔ `(providerId, externalSubject)`, unique per tenant+provider+subject), `MfaEnrollment` (TOTP
  secret ciphertext + `confirmedAt`, 1:1 account), `RecoveryCode` (hashed, `usedAt`), `FederationFlow`
  (state/nonce/PKCE-verifier/pendingLink, single-use, TTL). Value objects `FederatedAssertion` (validated
  subject+email+name), `TotpSecret`, `RecoveryCodeSet`, `SignInPolicy` (ssoRequired / mfaRequired /
  permittedSocial / jit settings / grace windows, resolved from `POLICY_CATALOG`). Invariants:
  one-tenant scope; link-after-proof for existing local accounts; at-most-one MFA enrollment; recovery
  code single-use; last-factor cannot be removed; assertion fail-closed. Events `IdentityProviderConfigured`,
  `FederatedSignIn`, `IdentityLinked`/`IdentityUnlinked`, `MfaEnrolled`/`MfaRemoved`/`RecoveryCodesRegenerated`,
  `RecoveryCodeUsed`, `SignInPolicyChanged` via the 003 outbox. Migration adds five tables + new policy
  keys; soft-delete `deletedAt` on the config; `RecoveryCode`/`FederationFlow` are append-then-consume.
- **contracts/:** REST under `/v1` — admin: `GET/POST/PATCH/DELETE
  /v1/organizations/{orgId}/identity-providers[/{providerId}]`, social/policy via the existing
  `PUT /v1/organizations/{orgId}/policies/{key}` (006). Federated sign-in:
  `POST /v1/auth/federation/{providerId}/start` → redirect URL, `POST /v1/auth/federation/{providerId}/callback`
  (OIDC) / `POST /v1/auth/saml/{providerId}/acs` (SAML ACS), `POST /v1/auth/federation/link/confirm`
  (proof-of-control). MFA: `POST /v1/auth/mfa/enroll`, `POST /v1/auth/mfa/confirm`,
  `POST /v1/auth/mfa/challenge` (second factor at sign-in), `DELETE /v1/auth/mfa`,
  `POST /v1/auth/mfa/recovery-codes/regenerate`, `GET /v1/auth/mfa/recovery-codes` (count only). Self
  identity links: `GET /v1/auth/identities`, `DELETE /v1/auth/identities/{linkId}`. Typed errors 403/409/
  422/404 per the Technical Context. Idempotency-Key on enroll/confirm/regenerate. Regenerate
  `@repo/api-client`.
- **application:** new `FederationService` (configureProvider / startSignIn / completeOidc / completeSaml
  / confirmLinkProof / linkIdentity / unlinkIdentity — JIT vs link-after-proof vs refuse, consent gate,
  session issuance delegated to 008's `AuthService`), `MfaService` (enroll / confirm / challenge / remove /
  regenerateRecoveryCodes / verifyAtSignIn), `SignInPolicyService` (resolves `SignInPolicy` from
  `POLICY_CATALOG`, enforces SSO-required / MFA-required + grace window at the next authentication
  boundary). All use cases pure — no HTTP/SQL/Redis; OIDC/SAML/TOTP/crypto via ports.
- **infrastructure:** `PrismaFederationRepository` / `PrismaMfaRepository` (events → 003 outbox in the
  write tx; recovery-code claim and `FederationFlow` claim use a guarded `updateMany`), `OidcClientAdapter`
  (`openid-client`), `SamlSpAdapter` (`@node-saml/node-saml`), `TotpAdapter` (`otplib`), `SecretBoxPort`
  adapter (AES-GCM with a KMS/env key) for at-rest secrets/seeds, `SocialProviderRegistry` (Google/
  Microsoft OIDC presets). Reuses 008's `SessionRepository` for federated session issuance.
- **presentation:** thin `FederationController` / `MfaController`; **Zod** boundary validation on the
  OIDC/SAML callback bodies before the application layer (Art. XVIII), class-validator DTOs on admin/MFA
  bodies; `JwtAuthGuard` + `@CurrentUser` on authenticated routes; `@CurrentTenantId()` + `X-Org-Id` on
  the public federation-start/callback flows; `@RateLimit` on start/callback/acs/challenge/recovery-code;
  `@Audit('federation.*')` / `@Audit('mfa.*')` on mutating paths; `Idempotency-Key` on enroll/regenerate.
- **frontend:** none in this slice — the "Sign in with your organization" button, the MFA enrollment/
  recovery-code screens, and the admin IdP-config + SSO/MFA-policy UX ship on the web/admin surface later
  over `@repo/api-client` + `@repo/design-tokens`/`@repo/ui-web`. This slice exposes the API they consume.
- **observability:** spans on the OIDC/SAML round-trip and TOTP verify; log fields carry
  `provider_id`/`tenant_id`/correlation id and **never** the assertion, secret, seed, or recovery code;
  audit events for every provider/link/MFA/policy change; SLO signals — federation callback latency,
  callback failure rate, TOTP verify failure rate, MFA challenge denials.
- **quickstart.md:** configure an OIDC provider for an org; first federated sign-in JIT-creates a learner;
  a second sign-in links to the same account; a provider-email matching an existing local account is
  refused until proof-of-control; enroll TOTP, confirm, sign in with a code then a recovery code (which
  can't be reused); enable SSO-required and watch the password path refuse; enable MFA-required and watch
  the grace window enforce; prove a cross-org provider is invisible.

## Complexity Tracking (deviations)

| Deviation | Why necessary | Simpler alternative rejected because |
|---|---|---|
| Organization sign-in policy folded into the 006 `POLICY_CATALOG` (new keys) rather than a dedicated `OrganizationSignInPolicy` aggregate/table | 006 already owns the per-org configurable-policy mechanism (`validatePolicy` + `PUT /policies/{key}`); SSO-required / MFA-required / permitted-social / JIT-domains / grace-windows are bounded scalar settings that fit it exactly | A bespoke aggregate would duplicate the catalog's bounds-checking + admin endpoint + audit with no independent lifecycle |
| IdP-initiated SAML (unsolicited ACS) out of scope; only SP-initiated (start → AuthnRequest → ACS) | SP-initiated keeps the `state`/`InResponseTo` replay defence and avoids the unsolicited-assertion attack surface; the spec's flow is "choose to sign in with it" (P1) | IdP-initiated needs extra anti-replay + a different trust model; deferred behind the same config |
| One SAML SP private key per provider config (not a single platform-wide SP key) | Lets each org rotate/revoke its federation trust independently and keeps a compromised key blast-radius to one org (Art. IV/V) | A shared SP key couples every org's trust and widens blast radius |
| Social providers limited to Google + Microsoft at launch, modelled as OIDC presets in `SocialProviderRegistry` | Spec Clarification fixes the launch set to these two OIDC providers, each per-org permit-listable | Building a generic social-provider plugin system now is speculative; new providers slot behind the same permit-list |
| Federated session issuance reuses 008's `AuthService`/`SessionRepository` rather than a parallel session path | One session model keeps rotation/reuse-detection/"sign out everywhere" uniform across password and federated sign-in (008 INV-3/INV-4) | A second session path would fork the security-critical rotation logic |
| No UI in this slice (sign-in button / MFA screens / admin IdP config deferred to the web/admin surface) | Backend-first; the UI features own their screens over the generated client | Hand-built screens here would duplicate later UI work |
| `FederationFlow` + recovery-code single-use enforced by a guarded Prisma `updateMany` (consume-if-unconsumed), not raw SQL row-locking | Single-row guarded update is race-safe and within the perf budget; keeps the slice Prisma-only | Raw `SELECT … FOR UPDATE` is unjustified at this scale; can be added if contention is measured |
