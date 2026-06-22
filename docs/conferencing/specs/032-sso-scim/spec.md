# Feature Specification: Enterprise SSO + SCIM (SAML 2.0 / OIDC, JIT Provisioning, Group→Role Mapping, SCIM Lifecycle)

**Feature Branch**: `032-sso-scim`
**Created**: 2026-06-20
**Status**: Draft
**Input**: "Enterprise SSO (SAML 2.0 / OIDC) behind an IdentityProviderPort (mock IdP, deterministic — no live IdP), JIT provisioning + IdP-group→6-role RBAC mapping, an org SsoConnection config (domain-bound), and SCIM 2.0 user provisioning/deprovisioning (an HR offboarding auto-revokes membership). Builds on 001 auth/sessions + org domain-restricted invites + memberships."

## Overview

This feature lets an organization delegate **authentication** to its enterprise Identity Provider (SAML 2.0 or OIDC) and delegate **lifecycle** (joiner/mover/leaver) to its HR/identity system via **SCIM 2.0** — while every resulting principal still flows through VideoMeet's EXISTING six-role RBAC matrix (feature 001) and never gains a privilege the matrix does not grant. It mirrors feature 019's machine-auth discipline exactly: an external identity boundary that resolves INTO the existing authorization model and is structurally incapable of broadening it.

It is a **new, sibling module** (`apps/api/src/sso`). It **consumes** (never rewrites): feature 001's `AuthService`/`SessionService`/`TokenService` (the SSO login mints a normal session + access token and returns the SAME response contract as `/auth/signin`), feature 001's `DomainRestrictionService` + `OrganizationDomain` (the asserted email is re-validated against the org's allowed domains), feature 001's `Membership` model (JIT creates/refreshes a membership at the mapped role; SCIM deprovision revokes it), feature 009's unchanged `AuditRecorder` (every event hash-chained), and feature 015's `EntitlementService` (SSO/SCIM is gated behind the enterprise plan). There is **no live IdP**: SAML/OIDC verification sits behind an `IdentityProviderPort` with a deterministic mock adapter — the standing LiveKit/Razorpay/calendar no-live-infra decision.

The behavior is governed by the constitution: **default-deny authorization** (Articles I/VI — an SSO login grants EXACTLY the mapped role, never a broadening; an unmapped group falls to the connection's lowest configured role; OWNER is never JIT-mintable), **multi-tenant isolation** (Article VII — every connection/mapping/SCIM-user row is org-scoped; a SCIM token resolves exactly one org and can never touch another), **server-authoritative, idempotent provisioning** (Article X — provision/deprovision are idempotent on natural keys; a deprovision revokes membership AND sessions in one transaction), **tamper-evident audit** (Article XIV — every login/provision/deprovision/config write is hash-chained with a PII-free payload), and **adapter-bounded external integration** (the IdP behind a port with a deterministic mock).

### Scope (owned)

- **SsoConnection (domain-bound config)** — an org configures one SSO connection per email **domain**, typed SAML or OIDC, carrying the IdP issuer/login URL and signing metadata (encrypted at rest, never logged), a `defaultRole` (the clamp floor), and a JIT toggle. One **ENABLED** connection authoritatively owns a domain (so a JIT login resolves the org from the email domain).
- **JIT provisioning** — on a verified assertion, the system resolves the connection by email domain, re-validates the email against the org's allowed domains, and — in ONE transaction — creates the Account (if absent; email marked verified because the IdP vouches for the org-bound domain) and creates/refreshes a Membership at the **mapped role**, then mints a session + access token (the `/auth/signin` response shape).
- **IdP-group → 6-role mapping** — a per-connection table maps an IdP group/role claim to one of the six org roles. The mapper returns the **highest mapped role among matched groups, clamped** to the connection ceiling, and **never OWNER**; an unmapped group yields `defaultRole`. This is the no-broadening invariant.
- **SCIM 2.0 user provisioning/deprovisioning** — an inbound `/scim/v2/Users` surface (POST/GET/PATCH/PUT/DELETE), authenticated by a per-connection bearer token (hashed at rest, shown once), idempotent on `(connection, externalId)`. A **deprovision** (`active=false` or DELETE) — an HR offboarding — **immediately** revokes the membership AND all of that user's sessions in the same transaction.
- **Authorization, attribution, tenancy & audit** — configuring SSO/SCIM is Owner/Admin (MFA-gated), Auditor read-only — REUSING `integration:read`/`integration:manage`. Every connection/mapping/SCIM-user/login event is attributed, org-scoped, and audited PII-free.

### Out of Scope (DESCOPED FOLLOW-UPS — named in plan.md, not dropped)

- **Live SAML xml-dsig / OIDC JWKS verification** — consumed behind the `IdentityProviderPort`; the deterministic mock stands in tonight. The control-plane is fully real.
- **Outbound SCIM / IdP-directory reconciliation @Cron sweeper** — a follow-up (the 019 dispatch-sweeper pattern) to catch deprovisions a flaky SCIM push misses.
- **IdP-initiated SLO (single logout) propagation, SP metadata publishing, and a web/admin SSO-config UI** — follow-ups.
- **Cross-org membership** — the feature-001 single-active-org rule stands; a multi-org SSO identity is out of scope (a conflicting login is refused, audited).

## User Scenarios & Testing *(mandatory)*

- **US1 — SSO login maps to exactly the mapped role.** An employee in IdP group `clinicians` (mapped → HOST) authenticates via SSO; a HOST membership is provisioned/refreshed and the issued token authorizes exactly HOST. **AS1:** an unmapped group provisions at `defaultRole` (PARTICIPANT) — never higher. **AS2:** a group mapped to a role above the connection ceiling is clamped; OWNER is never produced.
- **US2 — HR offboarding auto-revokes.** The org's HR system sends SCIM `PATCH active=false`; the membership is REVOKED and every session of that user is revoked in the same transaction — the user's existing access token is rejected on the next request.
- **US3 — Domain-bound, tenant-isolated.** A connection serves exactly its bound domain; an assertion for another domain is refused (`sso.login_denied`) with no partial account. A SCIM token for org A cannot touch org B (401/404).
- **US4 — Admin configures SSO/SCIM.** An Owner/Admin (MFA-enrolled) creates a connection, sets group→role mappings, and issues a SCIM token (shown once). An Auditor can read the config but not change it. A non-privileged member gets 403 (recorded `access.denied`).
- **US5 — Idempotent provisioning.** Re-POSTing the same SCIM user returns the existing record (no duplicate membership); a repeated SSO login refreshes the role rather than duplicating.

### Edge cases

- Account already a member of another org → refuse the SSO login (single-active-org, the invitation precedent), audited `sso.login_denied`.
- Disabled connection → both the JIT login and the SCIM surface default-deny.
- Bad/forged assertion (mock HMAC mismatch) or expired freshness window → `sso.login_denied`, no account created.
- A group mapped to OWNER is rejected at mapping-creation time (DTO) and clamped by the pure mapper (belt-and-suspenders).

## Functional Requirements

- **FR-001** The system MUST verify an SSO assertion through the `IdentityProviderPort` and reject any assertion it cannot verify (no account/membership side effect on rejection).
- **FR-002** A verified assertion MUST resolve its organization by the email domain's ENABLED `SsoConnection` and MUST re-validate the email against the org's `OrganizationDomain` allow-list.
- **FR-003** JIT provisioning MUST create/refresh a Membership at EXACTLY the group-mapped role (highest matched, clamped, never OWNER); an unmapped group MUST yield the connection's `defaultRole`.
- **FR-004** An SSO login MUST mint a normal session + access token (the `/auth/signin` contract) — no new token purpose, no privilege not in the matrix.
- **FR-005** SCIM provisioning MUST be idempotent on `(connection, externalId)`; a duplicate MUST return the existing user, not a second membership.
- **FR-006** A SCIM deprovision (`active=false`/DELETE) MUST, in one transaction, revoke the membership AND all of that user's sessions.
- **FR-007** Configuring SSO/SCIM MUST require `integration:manage` (Owner/Admin, MFA-gated); reading MUST require `integration:read`; both MUST be org-scoped and entitlement-gated.
- **FR-008** Every login/provision/deprovision/config write MUST emit a PII-free audit event through the unchanged recorder (no assertion body, no SCIM token, no IdP metadata in any payload).
- **FR-009** All SSO/SCIM data MUST be tenant-isolated; a credential/token for one org MUST be unable to read or mutate another's.

## Success Criteria

- **SC-001** 100% of SSO logins result in a membership at exactly the mapped role (proven by the matrix invariant test).
- **SC-002** A SCIM deprovision invalidates the user's live access token within the same request cycle.
- **SC-003** Zero cross-tenant reads/writes via SCIM token or connection (isolation test).
- **SC-004** No audit payload contains an assertion body, SCIM token, or IdP secret (scrub + constructor test).