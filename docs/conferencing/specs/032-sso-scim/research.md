# Phase 0 Research: Enterprise SSO + SCIM (032)

Every technology choice and design decision actually taken in the shipped feature is recorded here with a decision, rationale, and the alternative rejected. The spec's US1–US5 + FR-001…FR-009 are the input; these R-items are the concrete resolutions the data-model, contracts, and the JIT/SCIM transactions are built on. No `NEEDS CLARIFICATION` remains.

Conventions discovered in the scaffold and reused (so we do not rediscover them):

- Feature 019 (integrations) already established the machine-auth discipline: an external identity boundary that resolves INTO the existing six-role matrix and is structurally incapable of broadening it (the `credential-secret.ts` argon2id helpers, `mintSecret`/`hashSecret`/`verifySecret`/`parsePresentedSecret`, the `vmk_<keyId>.<secret>` format, the `assertScopeWithinBounds` no-escalation pure guard). This feature mirrors it for human identity.
- Feature 001 owns auth: `AuthService`/`SessionService`/`TokenService` (the `/auth/signin` `TokenPairResult` contract), `DomainRestrictionService` + `OrganizationDomain` (the org's allowed-domain allow-list), the `Account`/`Membership`/`Session` models, and `SessionService.revokeAllForAccount(accountId, reason, cid, meta, tx)` (the memberships.revoke immediate-revoke precedent).
- The `@Public` inbound-boundary discipline (billing/notification/integrations inbound): verify the SENDER's credential/signature BEFORE any logic, Zod-validate the external body, resolve the org from a STORED ref (never client-asserted), idempotent apply, unknown/cross-tenant ref ignored.
- Audit emission: typed `*-events.ts` constructors + a `*_ACTIONS` registry in `@repo/shared/src/audit.ts`; `AuditRecorder.KNOWN_ACTIONS` must spread the new registry or every emit throws "Unknown audit action". The in-tx `AuditRecorder.record(event, tx)` joins the state-change transaction (no unaudited path).
- Cross-feature seams are PORTS with a default mock adapter, rebound in the owning module (`{ provide: TOKEN, useExisting: Mock }`) — the LiveKit/Razorpay/calendar no-live-infra precedent.

---

## R1 — Reuse the matrix; do NOT author a new permission or role — resolves FR-007

**Decision.** The admin config plane reuses feature 019's `integration:read` / `integration:manage` permissions verbatim (`@OrgScoped` + `@RequirePermission`). No new permission is added; `rbac.test.ts` / the `ROLE_PERMISSIONS` matrix is untouched. Reads are `integration:read` (Owner/Admin + Auditor read-only); mutating writes are `integration:manage` (Owner/Admin, MFA-gated by the matrix's privileged-rows precedent). A non-privileged member → `403` with a recorded `access.denied` by the `PermissionsGuard`. A JIT login does NOT get a new permission either — it resolves a normal `Membership` at the mapped role and inherits that role's permissions.

**Rationale.** Article VI/XI: one authorization model, no parallel privilege path. Reusing `integration:manage` means SSO/SCIM config is governed identically to integrations config — zero RBAC matrix churn, zero new matrix risk.

**Alternatives rejected.** (a) A new `sso:manage`/`scim:manage` permission — rejected: adds matrix surface for no behavioral gain; SSO config is conceptually an integration. (b) A bespoke authz path for the config plane — rejected: that is the "separate privilege path" the constitution forbids.

---

## R2 — The no-broadening role mapper is a PURE function, unit-tested in isolation — resolves FR-003 (the no-escalation invariant)

**Decision.** The clamp lives in a pure `role-mapper.ts` (`mapGroupsToRole`) — no I/O, no Nest DI — exercised directly by `role-mapper.spec.ts` (the `assertScopeWithinBounds` discipline). Privilege ordering is the `ORG_ROLES` index (OWNER=0 most-privileged … a LOWER index is MORE privileged). The rule: the **ceiling** = the most-privileged of `defaultRole` ∪ every (non-OWNER) mapped role; the **matched** role = the most-privileged (non-OWNER) mapped role whose `idpGroup` the assertion asserts, defaulting to `defaultRole`; the result is `morePrivileged(matched, ceiling) ? ceiling : matched`. OWNER is excluded everywhere (`isJitMappableRole`): a stored OWNER mapping can never raise the ceiling and a group claiming OWNER floors to default.

**Rationale.** FR-003 + the no-broadening invariant: an SSO login grants EXACTLY the mapped role, never more. A pure function is total, deterministic, and provable by unit test (SC-001). Keeping it free of DI/DB means the security invariant is testable without a database.

**Alternatives rejected.** (a) Computing the role inside the login service — rejected: entangles the invariant with I/O and makes it harder to prove in isolation. (b) Letting OWNER be a legal mapping target — rejected directly (Owner is human-only; the spec edge case rejects it). (c) "First matched group wins" — rejected: order-dependent; "highest-privilege matched, clamped" is deterministic and safe.

---

## R3 — No live IdP: SAML/OIDC behind an `IdentityProviderPort` with a deterministic mock — resolves FR-001

**Decision.** Assertion verification sits behind `IdentityProviderPort.verify({ rawAssertion, config, maxSkewSec, now? }) → VerifiedAssertion | null`. Tonight `MockSamlOidcAdapter` fills it: it verifies an **HMAC-SHA256 over the CANONICAL JSON** of the claims (`{issuer, email(lowercased), groups(sorted), externalId, issuedAt}` via `stableStringify` — the webhook-signer canonical-bytes precedent), keyed by `config.verificationKeyRef`. It checks shape (Zod), issuer match, a freshness window (`|now − issuedAt| ≤ maxSkewSec`), and a **constant-time** signature compare (`timingSafeEqual` over hex buffers). On ANY failure it returns `null` (the caller denies with no side-effect) — it NEVER throws and NEVER performs a side effect. `IDENTITY_PROVIDER_PORT` is bound `useExisting: MockSamlOidcAdapter` in `SsoModule`. `signAssertion` / `canonicalAssertionForm` are exported so tests + a mock IdP produce valid assertions deterministically.

**Rationale.** The standing LiveKit/Razorpay/calendar no-live-infra decision: the control plane is fully real; only the cryptographic verification is mocked. A live xml-dsig (SAML) / JWKS (OIDC) verifier rebinds the port with NO interface change — a flagged follow-up. The `null`-on-failure (never-throw) contract makes the denial path total and side-effect-free.

**Alternatives rejected.** (a) A live xml-dsig/JWKS library tonight — rejected: no-live-infra standing decision; deferred behind the frozen port. (b) Throwing on verification failure — rejected: the caller must map a denial to `sso.login_denied` with NO account side-effect; a returned `null` is cleaner than exception control-flow. (c) Signing the raw blob without canonicalization — rejected: key-order sensitivity; the canonical-form precedent makes a mutation detectable.

---

## R4 — JIT = the invitation-acceptance transaction; mint the `/auth/signin` contract — resolves FR-004

**Decision.** A verified assertion runs a single `$transaction` that: find-or-creates the `Account` (with `emailVerifiedAt = now` ONLY because the IdP vouches the org-bound domain, and `passwordHash = 'sso-no-password'`); enforces single-active-org (an ACTIVE `Membership` in a DIFFERENT org refuses the login); find-or-creates/refreshes the `Membership` at the mapped role (`status = ACTIVE`, `revokedAt = null`); upserts the `ScimUser` link by `(connection, externalId)`; appends the append-only `SsoLoginEvent`; then `SessionService.createSession(accountId, userAgent, tx)`. After commit, `TokenService.signAccessToken({ sub, sid })` mints the access token. The response is the SAME shape as `/auth/signin` (`{ status:'ok', accessToken, accessTokenExpiresIn, refreshToken, account, membership }`) — no new token purpose. An erased account cannot be re-provisioned (`denied: 'account_erased'`).

**Rationale.** FR-004 + Article X (server-authoritative, idempotent): a single transaction makes the joiner side-effects atomic, and reusing `SessionService`/`TokenService` means an SSO principal is indistinguishable from a password principal downstream — zero parallel session/token code.

**Alternatives rejected.** (a) A new SSO-specific token purpose/claim — rejected: a privilege/path not in the matrix; the spec forbids it. (b) Creating the account/membership outside a transaction — rejected: a partial account on a mid-flow failure (the spec's "no partial account" edge case). (c) Trusting the IdP email without re-validating the org domain — rejected (see R5).

---

## R5 — Resolve the org by the VERIFIED email domain + re-validate the allow-list — resolves FR-002, US3

**Decision.** The login resolves the connection by the email domain, but verifies BEFORE trusting: an explicit `connectionId` (IdP-initiated) is loaded first; otherwise the service *peeks* the raw blob's claimed email to FIND a candidate ENABLED connection by `boundDomain`, then the port verifies against THAT connection's `idpConfig`, then the flow re-derives the domain from the **VERIFIED** email (never the peek) and asserts `verifiedDomain === connection.boundDomain` AND `DomainRestrictionService.isEmailAllowed(prisma, orgId, email)`. A mismatch / no-ENABLED-connection / disallowed domain → `sso.login_denied` (401 `SSO_LOGIN_DENIED`) with no side-effect. The connection must be `ENABLED`; the one-ENABLED-per-domain partial unique index guarantees a unique resolution.

**Rationale.** FR-002 + Article VII: the org is derived from a STORED, verified fact (the connection's `boundDomain`), never a client-asserted org id. Re-validating against `DomainRestrictionService` reuses feature 001's existing allow-list (one source of truth) and defends against an IdP that vouches an out-of-allow-list address.

**Alternatives rejected.** (a) Trusting the assertion's claimed org/domain before verifying — rejected (tenant isolation). (b) Skipping the `DomainRestrictionService` re-check because "the IdP vouched it" — rejected: the org's own allow-list is authoritative. (c) Resolving by `connectionId` only — rejected: an SP-initiated flow has no connection id; domain resolution is the default.

---

## R6 — SCIM = the `@Public` inbound boundary with a per-connection bearer; RAW Prisma — resolves FR-005/FR-009

**Decision.** `/scim/v2/Users` is `@Public` and authenticated by a per-connection bearer (`vmk_<keyId>.<plaintext>`) resolved by `ScimAuthService.resolveConnection`: parse the bearer, look up the connection by `scimKeyId` via the RAW global client, require `status = ENABLED` + a non-null `scimSecretHash`, and `verifySecret` (constant-time argon2id) the full presented token. A bad/missing bearer or non-ENABLED connection → `null` → `401 SCIM_UNAUTHORIZED` + an audited `scim.request_rejected`. All provisioning writes use the RAW `@Inject(PRISMA)` client scoped by the **resolved-connection's** org — NEVER `TenantPrismaService` (the request-scope trap on a `@Public` route), NEVER a client-asserted org. The whole surface is gated by `SCIM_PROVISIONING_ENABLED` (default false → every call rejected). The controller is `@ApiExcludeController()` (an external IdP/HR consumer, not a first-party client; the SCIM RFC is the contract).

**Rationale.** FR-005/FR-009 + Article VII: a SCIM bearer resolves EXACTLY ONE connection's org, so a bearer for org A can never touch org B (the resolved connection scopes every read/write; a cross-org PATCH → `404` because the row isn't in A's connection scope). The `@Public` + verify-before-logic + Zod-at-the-boundary mirrors the proven inbound precedents. RAW Prisma avoids the request-scope `TenantPrismaService` trap.

**Alternatives rejected.** (a) `TenantPrismaService` on the SCIM route — rejected: it is request-scoped and has no actor on a `@Public` route (the documented trap). (b) A session/JWT for SCIM — rejected: an IdP/HR system has no session; a per-connection bearer is the SCIM-native auth. (c) Trusting an org id in the SCIM body — rejected (tenant isolation).

---

## R7 — Deprovision is structural: membership + ALL sessions revoked in ONE transaction — resolves FR-006, SC-002

**Decision.** A SCIM deprovision (`PATCH active=false` / `PUT active=false` / `DELETE`) runs one `$transaction` that sets `ScimUser.active = false` AND, when an account is linked, finds the `Membership` (by `membershipId`, else by `(accountId, organizationId, status=ACTIVE)`) and sets it `REVOKED` (`revokedAt = now`) AND calls `SessionService.revokeAllForAccount(accountId, 'membership_revoked', cid, {}, tx)`. The deprovision is audited `scim.user_deprovisioned` (with `membershipRevoked` + `sessionsRevoked` counts) in the same tx. Idempotent: a re-deprovision is a benign no-op.

**Rationale.** FR-006 + SC-002 + Article X: revoking the membership without revoking the live sessions would leave a valid access token (the JWT is checked against the DB-authoritative session). Doing both in one transaction makes the immediate-revoke invariant impossible to forget — the e2e proves the live token is `401` on the next request.

**Alternatives rejected.** (a) Revoke the membership only, expire sessions lazily — rejected: an offboarded user keeps live access until token TTL (the spec's "rejected on the next request" is the requirement). (b) A post-commit session sweep — rejected: a crash between commit and sweep leaves live sessions; the in-tx revoke prevents it.

---

## R8 — Idempotency on the natural keys — resolves FR-005, US5

**Decision.** Two idempotency keys: `ScimUser.@@unique([ssoConnectionId, externalId])` (a re-POST returns the existing user `200`, never a second membership — P2002 caught, including the concurrent-create race) and `SsoGroupRoleMapping.@@unique([ssoConnectionId, idpGroup])` (set is an upsert, delete is a no-op when absent). A repeated JIT login upserts the `ScimUser` and refreshes the `Membership` role rather than duplicating.

**Rationale.** Article XII (idempotent provisioning on natural keys). The `externalId` is the IdP's stable subject id — the correct SCIM idempotency primitive (RFC 7643). Catching P2002 also makes the concurrent-create race safe (return the row that won).

**Alternatives rejected.** (a) Idempotency on email — rejected: `externalId` is the SCIM-stable key (an email can change). (b) No idempotency, trusting the IdP not to retry — rejected: SCIM clients retry; a duplicate must collapse.

---

## R9 — Secret-at-rest + PII-free audit — resolves FR-008, SC-004

**Decision.**
- **SCIM bearer:** minted server-side (`mintSecret`), stored as the argon2id `scimSecretHash` (the 019 `credential-secret.ts` precedent), shown **once** in the `IssuedScimTokenDto` and never re-readable. Verified constant-time. `scimKeyId` (the public `vmk_` id) is the lookup column.
- **IdP metadata:** `idpConfig` holds only the non-secret issuer + a verification-key *reference* (cert fingerprint / JWKS key id) — never a private key in clear.
- **Audit (Article XIV):** the typed `sso-scim-events.ts` constructors carry FACTS / ids / mapped role / a sha256 `assertionDigest` ONLY — never an assertion body, an email-as-payload-key, a SCIM bearer, or IdP signing metadata. The only subject reference a SCIM event carries is the IdP-opaque `externalId`. Config writes are `ACTOR=ACCOUNT`; JIT logins / SCIM provisioning / every denial are `ACTOR=SYSTEM` (the `@Public` boundary, no human session). Every event flows through the unchanged `AuditRecorder.record(event, tx)` in the same transaction.
- **Append-only evidence:** the `SsoLoginEvent` ledger records the digest, not the body, and is UPDATE/DELETE-refused by the DB trigger.

**Rationale.** Article XIII/XIV + FR-008/SC-004: auth secrets are verify-only → one-way hash; the assertion body / email are never persisted in clear in any audit or ledger row. The e2e asserts no audit payload for the org contains the asserted email or the signature, and the `assertionDigest` is a 64-char sha256.

**Alternatives rejected.** (a) Storing the SCIM bearer reversibly — rejected: verify-only → one-way hash is strongest. (b) Recording the asserted email/groups in the audit trail "for debugging" — rejected (PII; the digest is the evidence). (c) A separate SSO audit table — rejected (no parallel audit store; 009 owns integrity; the append-only `SsoLoginEvent` is per-login evidence, not the audit chain).

---

## R10 — New sibling module, no edit to 001 — resolves the build-order obligation

**Decision.** SSO/SCIM is a NEW sibling module `apps/api/src/sso` (a feature-019 `IntegrationsModule` sibling). It imports `DatabaseModule`, `AuditModule`, `AuthModule` (`SessionService`/`TokenService`), `RbacModule` (`TenantPrismaService` for the `@OrgScoped` plane), and `OrganizationsModule` (`DomainRestrictionService`). It binds `IDENTITY_PROVIDER_PORT → MockSamlOidcAdapter`. Three controllers: `SsoConfigController` (`@OrgScoped` admin config), `SsoCallbackController` (`@Public` JIT login), `ScimController` (`@Public` SCIM 2.0). Feature 001's auth code is consumed, never rewritten.

**Rationale.** Article XI/VI: composing the existing auth/domain/audit services keeps one source of truth and one authorization model. A sibling module isolates the new surface without touching 001.

**Alternatives rejected.** (a) Adding SSO into the auth module — rejected: bloats 001 and couples the IdP boundary to core auth. (b) Reimplementing session/token minting — rejected: must be the SAME `/auth/signin` contract (no parallel session machinery).

## Descoped follow-ups (recorded, behind the frozen port)

Live SAML xml-dsig / OIDC JWKS verification (rebinds `IDENTITY_PROVIDER_PORT`, no interface change); an outbound SCIM client + a reconciliation `@Cron` sweeper (the 019 dispatch-sweeper pattern, to catch deprovisions a flaky push misses); IdP-initiated SLO propagation; SP metadata publishing; a web/admin SSO-config UI; cross-org SSO identity (the single-active-org rule stands — a conflicting login is refused + audited).
