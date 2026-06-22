# Specification Quality Checklist: Enterprise SSO + SCIM

**Purpose**: Validate specification completeness and quality, AND record the shipped-code status of every FR/SC (this is a reverse-documentation checklist — feature 032 is built + merged to `main`).
**Created**: 2026-06-20
**Feature**: [spec.md](../spec.md)

## Content Quality

- [x] No implementation details (languages, frameworks, APIs) in the spec
- [x] Focused on user value and business needs
- [x] Written for non-technical stakeholders
- [x] All mandatory sections completed

## Requirement Completeness

- [x] No [NEEDS CLARIFICATION] markers remain
- [x] Requirements are testable and unambiguous
- [x] Success criteria are measurable
- [x] All acceptance scenarios are defined
- [x] Edge cases are identified
- [x] Scope is clearly bounded (owned vs descoped follow-ups)
- [x] Dependencies and assumptions identified (consumes 001/009/015; IdP behind a port)

## Feature Readiness

- [x] All functional requirements have clear acceptance criteria
- [x] User scenarios cover primary flows (US1–US5)
- [x] Feature meets measurable outcomes defined in Success Criteria
- [x] No implementation details leak into the specification

---

## Functional requirements — shipped status + proving invariant

Every FR is **DONE/shipped**. Each row cites the real implementation site and the loudly-named invariant test that proves it (`apps/api/test/sso-scim.e2e.spec.ts` unless noted; the pure mapper is `apps/api/src/sso/role-mapper.spec.ts`).

| FR | Requirement (abridged) | Status | Implemented in | Proving invariant test |
| --- | --- | --- | --- | --- |
| FR-001 | Verify the assertion via `IdentityProviderPort`; reject the unverifiable with NO side-effect | DONE | `identity-provider.port.ts` + `mock-saml-oidc.adapter.ts` (null on bad HMAC/stale/malformed/issuer); `sso-login.service.ts` maps null → `denied` | `INVARIANT: a forged assertion (bad HMAC) is REFUSED with no account side-effect` (asserts `account` is null) |
| FR-002 | Resolve the org by the email domain's ENABLED `SsoConnection`; re-validate against the org allow-list | DONE | `sso-login.service.ts` (peek→find ENABLED by `boundDomain`, verify, re-check `verifiedDomain===boundDomain` + `DomainRestrictionService.isEmailAllowed`); partial unique index `SsoConnection_bound_domain_enabled_key` | `INVARIANT US3: an assertion whose email domain != boundDomain is REFUSED`; `INVARIANT US3: a second ENABLED connection on the same domain is REFUSED (409)` |
| FR-003 | JIT creates/refreshes a Membership at EXACTLY the group-mapped role (highest, clamped, never OWNER); unmapped → `defaultRole` | DONE | pure `role-mapper.ts` `mapGroupsToRole`; called by `sso-login.service.ts` | `INVARIANT US1: JIT maps to EXACTLY the mapped role`; `INVARIANT AS1: an UNMAPPED group provisions at defaultRole FLOOR`; `INVARIANT AS2: OWNER via JIT is REFUSED`; `role-mapper.spec.ts` |
| FR-004 | An SSO login mints a normal session + access token (the `/auth/signin` contract); no new token purpose | DONE | `sso-login.service.ts` (`SessionService.createSession` + `TokenService.signAccessToken`, returns `TokenPairResult`); `sso-callback.controller.ts` | `INVARIANT US1` (asserts `status:'ok'`, `accessToken`, `refreshToken`, `membership`) |
| FR-005 | SCIM provisioning idempotent on `(connection, externalId)`; a duplicate returns the existing user, not a second membership | DONE | `scim-provisioning.service.ts` (find existing → 200; P2002 catch); `ScimUser @@unique([ssoConnectionId, externalId])` | `INVARIANT US5: SCIM provisioning is idempotent on (connection, externalId)`; `INVARIANT US5: re-login + re-POST same externalId is idempotent` |
| FR-006 | A SCIM deprovision revokes the membership AND ALL of the user's sessions in ONE transaction | DONE | `scim-provisioning.service.ts#deprovision` (Membership→REVOKED + `revokeAllForAccount('membership_revoked')` in one `$transaction`) | `INVARIANT US2/SC-002: SCIM deprovision kills the membership AND all sessions IMMEDIATELY` |
| FR-007 | Configuring requires `integration:manage` (Owner/Admin, MFA); reading `integration:read`; org-scoped + entitlement-gated | DONE | `sso-config.controller.ts` (`@OrgScoped` + `@RequirePermission`, reused 019 permissions) | `INVARIANT US4: default-deny config — a non-admin member gets 403` |
| FR-008 | Every login/provision/deprovision/config write emits a PII-free audit event (no body, no token, no IdP metadata) | DONE | `sso-scim-events.ts` (12 typed builders, in-tx via unchanged `AuditRecorder`); append-only `SsoLoginEvent` (digest only) | `INVARIANT SC-004: audit is complete + PII-FREE` (no email/signature in any payload; `assertionDigest` present) |
| FR-009 | All SSO/SCIM data tenant-isolated; a credential/token for one org cannot read/mutate another's | DONE | `organizationId` on every row; `scim-auth.service.ts` resolves exactly one connection's org; raw-Prisma scoped by resolved connection | `INVARIANT US3/SC-003: a SCIM bearer for org A cannot touch org B (tenant isolation)` |

## Success criteria — shipped status + proving invariant

| SC | Criterion | Status | Proving invariant test |
| --- | --- | --- | --- |
| SC-001 | 100% of SSO logins result in a membership at exactly the mapped role | DONE | `INVARIANT US1` + `INVARIANT AS1` + `INVARIANT AS2` + `role-mapper.spec.ts` (the pure clamp) |
| SC-002 | A SCIM deprovision invalidates the user's live access token within the same request cycle | DONE | `INVARIANT US2/SC-002` (the live `accessToken` returns **401** on the next request after deprovision) |
| SC-003 | Zero cross-tenant reads/writes via SCIM token or connection | DONE | `INVARIANT US3/SC-003` (org A's bearer PATCHing org B's user → 404; B's user untouched; garbage bearer → 401) |
| SC-004 | No audit payload contains an assertion body, SCIM token, or IdP secret | DONE | `INVARIANT SC-004` (asserts no email / no signature in any org audit payload; the `SsoLoginEvent` ledger stores a 64-char sha256 digest, not the body) |

## Notes (reverse-documentation)

- **No new RBAC permission.** The spec says configuring SSO/SCIM "REUSES `integration:read`/`integration:manage`" and the shipped controller does exactly that — zero matrix churn, so there is no `rbac.test.ts` change to cite (deliberate, per plan.md decision 1).
- **No live IdP / no UI.** Per the spec's Out of Scope + plan.md "Descoped", live SAML xml-dsig / OIDC JWKS, the outbound SCIM reconciliation `@Cron`, IdP-initiated SLO, SP metadata, the web/admin SSO-config UI, and cross-org SSO identity are deliberate follow-ups behind the frozen `IdentityProviderPort`. The control plane (config, JIT, SCIM, deprovision) is fully real and proven.
- **Append-only evidence beyond the audit chain.** The shipped feature adds an `SsoLoginEvent` append-only ledger (DB triggers `sso_login_event_no_update`/`_no_delete`) as per-login evidence, in ADDITION to the 009 audit events — recording the sha256 `assertionDigest`, never the body. This is an implementation detail the spec implies via FR-008 but does not name explicitly.
- **SCIM gating env.** The whole SCIM surface is gated by `SCIM_PROVISIONING_ENABLED` (default false); with it off, every SCIM call is a default-deny `401` + audited `scim.request_rejected`. Not an explicit FR — a safe-by-default operational guard.
