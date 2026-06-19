# Tasks: SSO, SAML & MFA

**Feature ID:** `040-sso-saml-mfa` · plan: `specs/040-sso-saml-mfa/plan.md`

> One test task per code task (Art. XX). `[P]` = parallelizable (independent files). Tag each task with
> its capability ID(s) where applicable. Build in layer order. This slice is API-only (no UI); it extends
> 008's `AuthService`/`Account`/`Session`/`PolicyService` and 006's `POLICY_CATALOG`.

## Phase 1 — Setup
- [ ] T001 [setup] Create `apps/api/src/modules/federation` with `domain/`, `application/`,
  `infrastructure/`, `presentation/` folders and `federation.tokens.ts` DI tokens (`FEDERATION_REPOSITORY`,
  `MFA_REPOSITORY`, `OIDC_PORT`, `SAML_PORT`, `TOTP_PORT`, `SECRET_BOX_PORT`, `SOCIAL_PROVIDER_REGISTRY`),
  mirroring 008's `TOKEN_SERVICE`/`PASSWORD_HASHER` token pattern. [AUTH-SSO]
- [ ] T002 [setup] Add deps `openid-client`, `@node-saml/node-saml`, `otplib`, `qrcode` to `apps/api`
  `package.json`; add env config keys `FEDERATION_SECRET_BOX_KEY`, `FEDERATION_CALLBACK_BASE_URL`,
  `FEDERATION_FLOW_TTL_SECONDS` (600), `TOTP_STEP_SECONDS` (30), `TOTP_SKEW` (1),
  `RECOVERY_CODE_SET_SIZE` (10) to the api config schema. [AUTH-SSO]

## Phase 2 — Schema & data model
- [ ] T010 [schema] Add Prisma models `IdentityProviderConfig`, `FederatedIdentityLink`, `MfaEnrollment`,
  `RecoveryCode`, `FederationFlow` to `packages/database/prisma/schema.prisma` per data-model.md (uuid(7),
  `tenant_id` columns, `@@unique([tenantId, providerId, externalSubject])`, `@@unique([tenantId, accountId])`
  on `MfaEnrollment`, `state @unique` on `FederationFlow`, soft-delete `deletedAt` on the config); generate
  the migration. [AUTH-SSO]
- [ ] T011 [schema] Add the six new keys to the 006 `POLICY_CATALOG` (`ssoRequired`, `mfaRequired`,
  `permittedSocial`, `jitEmailDomains`, `ssoGracePeriodDays` default 0, `mfaEnrollmentGraceDays` default 7)
  with bounds in `validatePolicy`; defaults preserve current sign-in behaviour. Update the test-harness
  TRUNCATE list with the five new tables. [AUTH-SSO]
- [ ] T012 [test] Schema/invariant test: `(tenantId, providerId, externalSubject)` and
  `(tenantId, accountId)` uniqueness enforced; new `POLICY_CATALOG` keys reject out-of-bounds values —
  `federation.schema.test.ts`. [AUTH-SSO]

## Phase 3 — Domain (pure)
- [ ] T020 [domain] `IdentityProviderConfig` aggregate (`configure`, `enable`/`disable`, `updateMatching`,
  `assertEnabled`; emits `IdentityProviderConfigured`) in
  `apps/api/src/modules/federation/domain/identity-provider-config.ts`. [AUTH-SSO]
- [ ] T021 [test] Domain unit: enable/disable transitions, `assertEnabled` refuses disabled, JIT-mode +
  matchClaim mutation — `identity-provider-config.test.ts`. [AUTH-SSO]
- [ ] T022 [domain] [P] `FederatedAssertion` value object (`{ externalSubject, email, displayName,
  emailVerified }`, fail-closed construction rejecting signature/issuer/audience/expiry/`state`/`nonce`
  failures) in `domain/federated-assertion.ts`. [AUTH-SSO]
- [ ] T023 [test] [P] Unit: `FederatedAssertion` rejects failed/expired/replayed/tampered inputs and never
  carries the raw assertion — `federated-assertion.test.ts`. [AUTH-SSO]
- [ ] T024 [domain] [P] `TotpSecret` value object (`verify(code, now)` accepts a current code within ±1
  30s window) in `domain/totp-secret.ts`. [AUTH-SSO]
- [ ] T025 [test] [P] Unit: `TotpSecret` window/skew acceptance + rejection outside the window —
  `totp-secret.test.ts`. [AUTH-SSO]
- [ ] T026 [domain] [P] `RecoveryCodeSet` value object (fixed-size set, exposes `raw[]` once at issue,
  persists only hashes, single-use semantics) in `domain/recovery-code-set.ts`. [AUTH-SSO]
- [ ] T027 [test] [P] Unit: `RecoveryCodeSet` hashes on persist, raw shown once, a spent code never
  succeeds again — `recovery-code-set.test.ts`. [AUTH-SSO]
- [ ] T028 [domain] [P] `SignInPolicy` value object resolved from `POLICY_CATALOG`
  (`{ ssoRequired, mfaRequired, permittedSocial, jitMode, jitEmailDomains, ssoGracePeriodDays,
  mfaEnrollmentGraceDays }`) with the grace-window math in `domain/sign-in-policy.ts`. [AUTH-SSO]
- [ ] T029 [test] [P] Unit: `SignInPolicy` resolution + SSO-required refusal + MFA grace-window expiry
  math — `sign-in-policy.test.ts`. [AUTH-SSO]
- [ ] T030 [domain] [P] Ports (`OidcPort`, `SamlPort`, `TotpPort`, `SecretBoxPort`,
  `SocialProviderRegistry`, `FederationRepository`, `MfaRepository`) and typed errors
  (`FederationFailedError` 401, `ConsentRequiredError`/`JitNotAllowedError`/`SocialNotPermittedError` 403,
  `ProofRequiredError`/`InvalidStateError`/`MfaAlreadyEnrolledError`/`MfaNotPendingError`/`MfaNotActiveError`/
  `LastFactorError` 409, `ProviderNotFoundError`/`LinkNotFoundError` 404) in `domain/ports.ts` +
  `domain/errors.ts`. [AUTH-SSO]
- [ ] T031 [test] [P] Unit: each typed error maps to its declared HTTP kind (401/403/404/409) —
  `federation-errors.test.ts`. [AUTH-SSO]

## Phase 4 — Application (use cases)
- [ ] T040 [app] `FederationService` (`configureProvider`, `startSignIn` (creates single-use
  `FederationFlow`, social permit-list check), `completeOidc`/`completeSaml` (validate assertion →
  JIT-create vs link-after-proof vs refuse, minor consent gate via 009 `ConsentService.isGranted`, session
  via 008 `AuthService`), `confirmLinkProof`, `linkIdentity`, `unlinkIdentity` (last-factor guard)) in
  `application/federation.service.ts`; Clock + IdGenerator injected, ports only. [AUTH-SSO]
- [ ] T041 [test] [app] Use-case unit: JIT create vs link vs `PROOF_REQUIRED` vs `JIT_NOT_ALLOWED`,
  minor `CONSENT_REQUIRED` fail-closed, social `SOCIAL_NOT_PERMITTED`, unlink last-factor refusal
  (clock injected, ports faked) — `federation.service.test.ts`. [AUTH-SSO]
- [ ] T042 [app] `MfaService` (`enroll` (pending, unconfirmed; 409 if already enrolled), `confirm`
  (verify current code → activate, issue `RecoveryCodeSet` once), `challenge` (current code or unused
  recovery code → consume single-use), `remove` (last-factor guard), `regenerateRecoveryCodes`
  (invalidate prior generation), `verifyAtSignIn`) in `application/mfa.service.ts`. [AUTH-SSO]
- [ ] T043 [test] [app] Use-case unit: enroll→confirm→challenge, recovery-code single-use + remaining
  decrement, re-enroll 409, remove last-factor 409, regenerate invalidates prior batch —
  `mfa.service.test.ts`. [AUTH-SSO]
- [ ] T044 [app] `SignInPolicyService.evaluate(tenantId, accountId, context)` resolving `SignInPolicy`
  from `POLICY_CATALOG` and enforcing SSO-required (refuse password path) + MFA-required grace window,
  consulted on both sign-in paths and protected requests, in `application/sign-in-policy.service.ts`.
  [AUTH-SSO]
- [ ] T045 [test] [app] Use-case unit: SSO-required refuses the password path, MFA-required blocks after
  the grace window and permits within it (clock injected) — `sign-in-policy.service.test.ts`. [AUTH-SSO]

## Phase 5 — Infrastructure (adapters)
- [ ] T050 [infra] `PrismaFederationRepository` (config CRUD soft-delete; link create/find by
  `(tenantId, providerId, externalSubject)`; `FederationFlow` create + single-use claim via guarded
  `updateMany` `consumedAt: null`; events → 003 outbox via `appendToOutbox` in the write tx) in
  `infrastructure/prisma-federation.repository.ts`. [AUTH-SSO]
- [ ] T051 [test] [infra] Integration against local Postgres: link upsert no-duplicate, flow consumed
  once (replay finds it consumed), `FederatedSignIn`/`IdentityLinked` emitted in-tx —
  `federation.repository.integration.test.ts`. [AUTH-SSO]
- [ ] T052 [infra] `PrismaMfaRepository` (enrollment upsert with `(tenantId, accountId)` guard;
  recovery-code batch insert; single-use claim via guarded `updateMany` `usedAt: null`; remaining count
  by current `generationId`; events → 003 outbox) in `infrastructure/prisma-mfa.repository.ts`. [AUTH-SSO]
- [ ] T053 [test] [infra] Integration: at-most-one enrollment, recovery-code claim single-use under
  concurrent attempts, `MfaEnrolled`/`RecoveryCodeUsed` emitted — `mfa.repository.integration.test.ts`.
  [AUTH-SSO]
- [ ] T054 [infra] [P] `OidcClientAdapter` (`openid-client`: `discoveryStart` + PKCE, `exchangeCode` →
  validated claims) implementing `OidcPort` in `infrastructure/oidc-client.adapter.ts`. [AUTH-SSO]
- [ ] T055 [test] [P] Integration: `OidcClientAdapter` builds an authorization URL with state/nonce/PKCE
  and rejects a mismatched/expired code — `oidc-client.adapter.test.ts`. [AUTH-SSO]
- [ ] T056 [infra] [P] `SamlSpAdapter` (`@node-saml/node-saml`: `buildAuthnRequest`, `validateResponse`
  with signature/issuer/audience/`InResponseTo`) implementing `SamlPort` in
  `infrastructure/saml-sp.adapter.ts`. [AUTH-SSO]
- [ ] T057 [test] [P] Integration: `SamlSpAdapter` accepts a signed assertion and rejects unsigned/
  wrong-issuer/replayed — `saml-sp.adapter.test.ts`. [AUTH-SSO]
- [ ] T058 [infra] [P] `TotpAdapter` (`otplib` generate/verify) + `qrcode` otpauth URI rendering
  implementing `TotpPort` in `infrastructure/totp.adapter.ts`. [AUTH-SSO]
- [ ] T059 [test] [P] Integration: `TotpAdapter` generates a verifiable secret and the otpauth URI/QR
  round-trips a code — `totp.adapter.test.ts`. [AUTH-SSO]
- [ ] T060 [infra] [P] `SecretBoxAdapter` (AES-GCM seal/open with KMS/env key) implementing
  `SecretBoxPort` for at-rest secrets/seeds in `infrastructure/secret-box.adapter.ts`. [AUTH-SSO]
- [ ] T061 [test] [P] Integration: `SecretBoxAdapter` round-trips, rejects tampered ciphertext, never
  emits plaintext — `secret-box.adapter.test.ts`. [AUTH-SSO]
- [ ] T062 [infra] [P] `SocialProviderRegistry` (Google/Microsoft OIDC presets, permit-list lookup) in
  `infrastructure/social-provider-registry.ts`. [AUTH-SSO]
- [ ] T063 [test] [P] Integration: registry returns Google/Microsoft presets and a permit-list miss is
  not offered — `social-provider-registry.test.ts`. [AUTH-SSO]
- [ ] T064 [infra] Scheduled sweep of expired `FederationFlow` rows (`expiresAt < now`) in
  `infrastructure/federation-flow-sweep.ts`. [AUTH-SSO]
- [ ] T065 [test] [infra] Integration: sweep deletes only expired, unconsumed flows —
  `federation-flow-sweep.test.ts`. [AUTH-SSO]

## Phase 6 — Presentation
- [ ] T070 [api] Admin `FederationController` under `JwtAuthGuard` (org-admin, resource-scoped):
  `GET/POST/PATCH/DELETE /v1/organizations/:orgId/identity-providers[/:providerId]` with class-validator
  DTOs, write-only `config` never reflected back, `@Audit('federation.provider_configured')`; OpenAPI tag
  `federation`. [AUTH-SSO]
- [ ] T071 [test] [api] Contract: admin CRUD; secrets never returned; 404 `PROVIDER_NOT_FOUND`, 422
  unknown kind — covered via OpenAPI emit + integration —
  `federation-admin.controller.test.ts`. [AUTH-SSO]
- [ ] T072 [api] Public federated sign-in routes (rate-limited, `X-Org-Id` required via
  `@CurrentTenantId()`): `POST /v1/auth/federation/:providerId/start` (20/60s),
  `POST /v1/auth/federation/:providerId/callback` (20/60s), `POST /v1/auth/saml/:providerId/acs` (20/60s),
  `POST /v1/auth/federation/link/confirm` (10/60s); Zod boundary validation of the untrusted callback
  bodies (Art. XVIII) before the application layer; generic `FEDERATION_FAILED`. [AUTH-SSO]
- [ ] T073 [test] [api] Contract: start → redirectUrl, callback JIT/link, `PROOF_REQUIRED` 409,
  `CONSENT_REQUIRED` 403, missing `X-Org-Id` 422, generic failure leaks nothing —
  `federation-signin.controller.test.ts`. [AUTH-SSO]
- [ ] T074 [api] `MfaController` under `JwtAuthGuard`: `POST /v1/auth/mfa/enroll` (Idempotency-Key),
  `POST /v1/auth/mfa/confirm` (10/60s, Idempotency-Key), `POST /v1/auth/mfa/challenge` (10/60s),
  `DELETE /v1/auth/mfa`, `POST /v1/auth/mfa/recovery-codes/regenerate` (5/60s, Idempotency-Key),
  `GET /v1/auth/mfa/recovery-codes` (count only); `@Audit('mfa.*')`; OpenAPI tag `mfa`. [AUTH-SSO]
- [ ] T075 [test] [api] Contract: enroll→confirm shows codes once, challenge with code/recovery,
  `MFA_ALREADY_ENROLLED` 409, `LAST_FACTOR` 409, `remaining` count only —
  `mfa.controller.test.ts`. [AUTH-SSO]
- [ ] T076 [api] Self identity management under `JwtAuthGuard`: `GET /v1/auth/identities` (`MyIdentities`
  read model) and `DELETE /v1/auth/identities/:linkId` (`@Audit('federation.identity_unlinked')`,
  last-factor guard). [AUTH-SSO]
- [ ] T077 [test] [api] Contract: identities list shape, unlink 404 `LINK_NOT_FOUND`, unlink last factor
  409 `LAST_FACTOR` — `identities.controller.test.ts`. [AUTH-SSO]

## Phase 7 — Wire & cross-module
- [ ] T080 [wire] `FederationModule` imports `AuthModule` (008), `TenantsModule` (006),
  `ConsentModule` (009); provides `FederationService`/`MfaService`/`SignInPolicyService`; binds
  `FEDERATION_REPOSITORY`/`MFA_REPOSITORY`/`OIDC_PORT`/`SAML_PORT`/`TOTP_PORT`/`SECRET_BOX_PORT`/
  `SOCIAL_PROVIDER_REGISTRY` to adapters; registers controllers + the flow sweep; exports
  `SignInPolicyService`. [AUTH-SSO]
- [ ] T081 [wire] Rebind 008's auth path to consult `SignInPolicyService.evaluate` at the authentication
  boundary (SSO-required refuses the password path, MFA-required enforces grace window) and route the
  MFA second-factor through `MfaService.verifyAtSignIn`. [AUTH-SSO]

## Phase 8 — Frontend
- [ ] None — this slice is API-only. The org sign-in button, MFA enrollment/recovery-code screens, and the
  admin IdP-config + SSO/MFA-policy UX ship later on the web/admin surface over `@repo/api-client`; this
  slice exposes the API they consume (plan.md frontend note).

## Safety invariants (Art. II — must be in `test:invariants:gate`)
- [ ] INV-1 NO-CROSS-TENANT-FEDERATION: a provider/link/enrollment is never reachable cross-org; a
  sign-in/lookup under a different tenant resolves nothing (SC-006) —
  `no-cross-tenant-federation.invariant.test.ts`.
- [ ] INV-2 LINK-AFTER-PROOF: a provider-asserted email matching an existing local account grants no
  session and binds no `FederatedIdentityLink` until proof-of-control succeeds (FR-006, SC-002) —
  `link-after-proof.invariant.test.ts`.
- [ ] INV-3 LAST-FACTOR: a member can never remove their last remaining sign-in method (last link with no
  password, or the only factor) (FR-007, SC-008) — `last-factor.invariant.test.ts`.
- [ ] INV-4 ASSERTION-FAIL-CLOSED: a failed/cancelled/expired/replayed/tampered return, and a replayed
  single-use `FederationFlow`, grant 0 sessions (FR-004, SC-003) — `assertion-fail-closed.invariant.test.ts`.
- [ ] INV-5 RECOVERY-CODE-SINGLE-USE: a consumed recovery code never succeeds again; regeneration
  invalidates all prior `generationId` codes (FR-010, SC-004) — `recovery-code-single-use.invariant.test.ts`.
- [ ] INV-6 NO-SECRET-EXPOSURE: OIDC/SAML secrets, TOTP seeds, and recovery codes are stored only in
  protected form and never logged or returned after their single display (FR-017, SC-007) —
  `no-secret-exposure.invariant.test.ts`.
