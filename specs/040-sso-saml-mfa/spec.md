# Feature Specification: SSO, SAML & MFA

**Feature ID:** `040-sso-saml-mfa`
**Status:** Draft
**Inputs:** `speckit-prompts/040-sso-saml-mfa/specify.md`

> Tech-AGNOSTIC. Describe behavior and outcomes — no framework, DB, HTTP status code, or class names.
> Cross-cutting requirements are inherited from the Definition of Done below; describe only what is
> unique to this feature.

## Summary

Let an organization connect its own identity provider so members sign in once through their
institution (or a social account) instead of a separate password, automatically get an account on
first sign-in, link that federated identity to any email account they already have, and protect their
account with a second factor — so each organization can enforce its own sign-in and second-factor
rules without the platform managing every member's password.

> **Context (why this slice exists):** This slice extends **008 (auth, identity & authorization)**,
> which shipped email-and-password sign-in, session/refresh-token families with rotation and
> reuse-detection, password recovery, and role/ownership authorization — but **deferred MFA/TOTP and
> recovery codes (008 FR-004/FR-005)** and declared "email is the primary identifier; alternative
> sign-in methods are out of scope." It builds on **006 (tenancy & organizations)**, which provides
> the per-organization profile and the catalog of organization-configurable policies, and on the
> explicit per-request organization selector. This feature closes the gap by adding federated
> single sign-on (institutional identity providers and social accounts), just-in-time account
> creation, identity linking, the still-missing second factor with recovery codes, and the
> organization-level policies that let an organization require SSO and/or a second factor of its
> members.

## Clarifications

### Session 2026-06-20

- Q: When a provider asserts an email that already has a local (password) account in the same organization, is the federated identity linked automatically or only after the member proves control? → A: **Link only after proof of control** — the member must complete the existing account's first factor (or an out-of-band email-ownership verification) before the federated identity is bound; until then no session is granted (fail-closed against account takeover via a forged/registered IdP email). Once an account is already linked to a federated identity, subsequent sign-ins through that provider link reach it directly.
- Q: When an organization enables an SSO or second-factor requirement, are existing sessions forced to comply immediately, at next sign-in, or after a grace period? → A: **Re-evaluated at the next request and enforced at next authentication boundary, with a configurable grace period (default 0 for SSO-required, 7 days for second-factor enrollment)** — existing sessions are not hard-killed mid-flight, but any protected action re-checks policy; SSO-required takes effect at next sign-in immediately, while second-factor-required gives members a bounded enrollment window before protected actions are blocked. The grace window is organization-configurable within platform bounds.
- Q: Which social providers are in scope at launch beyond a major mail provider and a major workplace provider? → A: **Google (Workspace/Gmail) and Microsoft (Entra ID/Outlook) only at launch**, both OIDC-based, each individually permit-listable per organization; additional social providers are deferred and added behind the same per-organization permission model.
- Q: May an administrator restrict just-in-time creation to specific verified email domains, and what is the default role for a JIT-created member? → A: **Yes — administrators may restrict JIT creation to an allow-list of verified email domains (empty allow-list = JIT disabled, sign-in refused for unmatched identities), and a JIT-created member defaults to the organization's least-privileged default member role (learner) from 006**; elevation requires an explicit administrator action.
- Q: Are minors permitted to use federated/social sign-in, and how is DPDP verifiable-consent handled? → A: **Federated and social sign-in are allowed for minors only when the organization's guardian-consent state (feature 009) is satisfied; otherwise the session is refused fail-closed** — JIT account creation for an unconsented minor does not grant a usable session, and attribute sharing from the provider is consent-gated per Article VI.

## User stories (priority order; each independently testable = a viable MVP)

- **P1 (MVP):** As a member of an organization that uses its own identity provider, I want to sign in
  through that provider instead of a platform password, so that I use my existing institutional login
  and the platform never holds a separate password for me.
  - Acceptance (Given/When/Then):
    - **Given** my organization has a configured identity provider, **When** I choose to sign in with
      it and authenticate successfully there, **Then** I am returned to the platform with an
      authenticated session scoped to my organization, exactly as a normal sign-in.
    - **Given** I have never signed in before, **When** I complete sign-in through the provider for the
      first time, **Then** an account is created for me automatically with the attributes the provider
      asserts (at least my email and display name), placed in my organization.
    - **Given** an account already exists for the email the provider asserts, **When** I complete
      sign-in through the provider, **Then** my federated identity is linked to that existing account
      rather than creating a duplicate, and I sign into the same account.
    - **Given** the provider returns a failed, cancelled, or tampered sign-in, **When** I am returned
      to the platform, **Then** no session is granted and I see a clear, non-leaking refusal.

- **P2:** As a security-conscious member, I want to enroll a second factor and receive single-use
  recovery codes, so that my account stays protected even if my password or institutional login leaks,
  and I can still get in if I lose my device.
  - Acceptance (Given/When/Then):
    - **Given** I am signed in, **When** I enroll a second factor and confirm it with a current code,
      **Then** my second factor becomes active and I am shown a set of single-use recovery codes once.
    - **Given** I have a second factor enrolled, **When** I sign in with the correct first factor but no
      or an invalid second-factor code, **Then** access is refused until a valid second factor (or a
      recovery code) is supplied.
    - **Given** I use one of my recovery codes, **When** sign-in succeeds with it, **Then** that code
      can never be used again and the count of remaining codes drops by one.
    - **Given** I am signed in, **When** I remove my second factor or regenerate recovery codes, **Then**
      the change takes effect immediately and any previously shown codes are invalidated.

- **P2:** As an organization administrator, I want to configure my organization's identity provider and
  decide whether members must use it and/or must have a second factor, so that sign-in matches my
  institution's security rules.
  - Acceptance (Given/When/Then):
    - **Given** I administer my organization, **When** I register an identity provider with the details
      it requires and the platform validates them, **Then** that provider becomes available for my
      organization's members and is never visible to or usable by any other organization.
    - **Given** I require single sign-on for my organization, **When** a member tries to sign in with a
      platform password instead, **Then** the password path is refused and they are directed to the
      provider.
    - **Given** I require a second factor for my organization, **When** a member without one enrolled
      tries to act, **Then** they are required to enroll a second factor before continuing.

- **P3:** As any member, I want to sign in with a common social account (such as a major mail or
  workplace provider), so that I can get started without a separate password where my organization
  permits it.
  - Acceptance (Given/When/Then):
    - **Given** my organization permits a given social sign-in option, **When** I authenticate with that
      social account, **Then** I am signed in (account created on first use, or linked to my existing
      email account) just like an institutional provider.
    - **Given** my organization does not permit social sign-in, **When** I attempt it, **Then** it is
      refused.

## Functional requirements

- **FR-001:** The system MUST let an organization administrator configure, for their own organization,
  one or more federated identity providers of the supported kinds — a redirect-based delegated-login
  provider and an assertion-based enterprise federation provider — and MUST validate the configuration
  before it can be used.
- **FR-002:** The system MUST scope every identity-provider configuration to exactly one organization,
  and MUST never let one organization see, use, or sign in through another organization's provider.
- **FR-003:** The system MUST let a member sign in by delegating authentication to a configured
  provider and, on a successful, verified return, establish an authenticated session scoped to that
  member's organization, equivalent in standing to a password sign-in.
- **FR-004:** The system MUST reject any provider sign-in whose returned assertion is failed,
  cancelled, expired, replayed, or fails integrity/authenticity validation, granting no session and
  revealing nothing about why beyond a generic refusal.
- **FR-005:** The system MUST create an account just-in-time on a member's first successful sign-in
  through a provider, populated from the attributes the provider asserts (at minimum a verified email
  and a display name) and placed in the organization the provider belongs to.
- **FR-006:** The system MUST, when a provider asserts an email that already has an account in the same
  organization, link the federated identity to that existing account rather than create a duplicate, so
  that one member has one account regardless of how many ways they sign in. When the matching account
  is an existing local (password) account, the system MUST link the federated identity only after the
  member proves control of that account — by completing its first factor, or by an out-of-band
  email-ownership verification — and MUST grant no session until that proof succeeds, so a
  provider-asserted email can never silently take over an existing local account.
- **FR-007:** The system MUST let a member link and unlink federated identities on their own account,
  and MUST prevent a member from removing their last remaining way to sign in.
- **FR-008:** The system MUST let a member enroll an authenticator-app second factor, confirm it before
  it becomes active, and issue a fixed set of single-use recovery codes shown exactly once at
  enrollment.
- **FR-009:** The system MUST require a valid second factor — a current authenticator code or an unused
  recovery code — after the first factor when the member has one enrolled or when their organization
  requires one, before granting a session.
- **FR-010:** The system MUST treat each recovery code as single-use, MUST invalidate a code once used,
  MUST let a member view how many remain and regenerate the full set (invalidating all prior codes),
  and MUST let a member remove their second factor.
- **FR-011:** The system MUST let an organization administrator require single sign-on for their
  organization — refusing the platform-password path for members and directing them to the configured
  provider — as an organization-configurable policy bounded by what the platform permits.
- **FR-012:** The system MUST let an organization administrator require a second factor for their
  organization, after which members without one are required to enroll before performing protected
  actions. When such a requirement is enabled, the system MUST re-evaluate it on each subsequent
  request rather than hard-killing existing sessions mid-flight: an SSO requirement takes effect at the
  next authentication boundary (default grace period 0), and a second-factor requirement gives members
  a bounded enrollment window (default 7 days) after which protected actions are blocked until they
  enroll. The grace window MUST be organization-configurable within platform-defined bounds.
- **FR-013:** The system MUST let an organization administrator choose which social sign-in options (if
  any) are permitted for their organization, and MUST refuse any social sign-in option the organization
  has not permitted. At launch the supported social options are Google (Workspace/Gmail) and Microsoft
  (Entra ID/Outlook), both OIDC-based and each individually permit-listable per organization;
  additional social providers are deferred and added behind the same per-organization permission model.
- **FR-014:** The system MUST limit the rate of provider sign-in attempts, second-factor verifications,
  and recovery-code uses to resist guessing and abuse, consistent with the platform's existing
  protections on sign-in flows.
- **FR-015:** The system MUST honor an organization's choice of how to match a provider-asserted
  identity to a member, and MUST refuse sign-in for a provider-asserted identity that cannot be matched
  to an allowed member of that organization when just-in-time creation is not permitted. An
  administrator MUST be able to restrict just-in-time creation to an allow-list of verified email
  domains — an empty allow-list meaning just-in-time creation is disabled and sign-in is refused for
  any identity that does not already match an existing member — and a just-in-time-created member MUST
  default to the organization's least-privileged default member role (learner) from 006, with any
  elevation requiring an explicit administrator action.
- **FR-016:** The system MUST record sensitive identity-federation and second-factor events — provider
  configured or changed, federated sign-in, identity linked or unlinked, second factor enrolled,
  removed or recovery codes regenerated, recovery code used, and SSO/second-factor policy changes — to
  the tamper-evident audit trail without exposing secrets or assertion contents.
- **FR-017:** The system MUST never expose, log, or return provider secrets, second-factor seeds, or
  recovery codes after their single display, and MUST store all such material only in protected form.

## Key entities (plain-language business concepts)

- **Identity Provider Configuration:** an organization's setup for one federated sign-in source — its
  kind (delegated-login or enterprise-federation), the trust and endpoint details required to validate
  its sign-ins, an enabled/disabled state, and the rules for matching its asserted identities to
  members; belongs to exactly one organization.
- **Federated Identity Link:** the binding between one member's account and one external identity at a
  provider (the stable identifier the provider asserts for that person), so the same person signing in
  the same way always reaches the same account; a member may have several links.
- **Second Factor Enrollment:** a member's active additional proof of identity (an authenticator-app
  secret in protected form) plus its confirmation state; one per member.
- **Recovery Codes:** a fixed set of single-use backup codes issued at second-factor enrollment, each
  usable once, with a count of how many remain; shown to the member only at issue time.
- **Organization Sign-in Policy:** the organization-configurable rules governing sign-in for this
  feature — whether single sign-on is required, whether a second factor is required, and which social
  sign-in options are permitted; bounded by platform-defined allowed values; belongs to one
  organization.
- **Account (extended):** the existing member identity from 008, now reachable through a platform
  password and/or one or more federated identity links, optionally protected by a second factor.

## Success criteria (measurable, user-observable, ZERO technology nouns)

- **SC-001:** A member of an organization with a configured provider can complete a federated sign-in
  and reach the platform with an active session in no more than 3 distinct steps after choosing that
  provider.
- **SC-002:** A first-time federated sign-in creates exactly one account for the member, and a member
  whose asserted email already has an account links to it with 0 duplicate accounts created across the
  test suite.
- **SC-003:** 100% of provider sign-ins that are failed, cancelled, expired, replayed, or fail
  authenticity validation result in 0 sessions granted.
- **SC-004:** A member can enroll a second factor and is shown their recovery codes exactly once; each
  recovery code succeeds at most once and 0 reuses of a spent code ever succeed across the test suite.
- **SC-005:** When an organization requires a second factor or single sign-on, 100% of members are held
  to that requirement and 0 members bypass it through another sign-in path.
- **SC-006:** 0 cross-organization provider configurations are visible or usable, and 0 federated
  sign-ins reach an account outside the asserting provider's organization, across the full test suite.
- **SC-007:** 100% of provider, identity-link, second-factor, and sign-in-policy changes appear in the
  review trail attributed to the acting member or administrator, with 0 secrets, second-factor seeds,
  or recovery codes exposed.
- **SC-008:** A member who removes a sign-in method is prevented from removing their last one in 100% of
  attempts, so 0 members are ever left unable to sign in.

## Assumptions

- Assumes feature 008 (auth, identity & authorization) is delivered: it provides the account,
  session/refresh-token families with rotation and reuse-detection, role/ownership authorization, the
  rate-limiting of sign-in flows, and the audit trail this feature extends; the MFA/TOTP and
  recovery-code requirements deferred there (008 FR-004/FR-005) are **completed here**.
- Assumes feature 006 (tenancy & organizations) is delivered: it provides the per-organization profile,
  the organization-configurable policy catalog this feature adds entries to (SSO-required,
  second-factor-required, permitted social options), and the explicit per-request organization
  selector used to know which organization's provider applies.
- Assumes feature 009 (consent & compliance) provides any consent-gating needed when a provider or
  social account shares personal attributes, and that audited federation events feed feature 025
  (audit logging).
- A just-in-time-created member defaults to the organization's least-privileged default member role
  (learner, from 006); an administrator may narrow just-in-time creation to an allow-list of verified
  email domains, and an empty allow-list disables just-in-time creation entirely (see FR-015).
- Supported provider kinds are a redirect-based delegated-login provider and an assertion-based
  enterprise federation provider; the launch social options are Google (Workspace/Gmail) and Microsoft
  (Entra ID/Outlook), each per-organization permit-listable (see FR-013), and a federated identity is
  linked to an existing local (password) account only after the member proves control of it (see
  FR-006).
- Minors may use federated/social sign-in only when the organization's guardian-consent state (feature
  009) is satisfied; an unconsented minor's just-in-time sign-in is refused fail-closed and grants no
  usable session, and provider attribute sharing is consent-gated per Article VI.
- Email remains the human-readable primary identifier; this feature adds federated identity links
  alongside it rather than replacing it.

**Implements** AUTH-SSO; **satisfies** Articles IV, V, X, XVIII (also II/IX, VI).

---

## Definition of Done (inherited by every feature — Lumen constitution)

Every feature, in addition to its own acceptance scenarios, is **not done** until:

- **Tests (Art. XX):** every code task ships with a test; unit + integration + contract pass; any safety
  invariant it touches is covered by `test:invariants:gate`.
- **Contract-first (Art. XI):** new/changed routes in the OpenAPI 3.1 doc; `@repo/api-client` regenerated.
- **Strict TS (Art. XVII):** compiles clean under strict mode, no `any`.
- **Clean/Hexagonal (Art. XII) & use-case purity (Art. III):** rules in the domain; thin controllers;
  infra behind ports; use cases free of HTTP/SQL/Redis.
- **Multi-tenancy (Art. IV):** tenant-scoped data carries `tenant_id`, filtered by tenant, no cross-tenant path.
- **Security & authz (Art. V):** resource-scoped authorization in the application layer; rate-limited where
  public; no secrets/PII in logs.
- **Privacy/consent (Art. VI):** personal-data flows consent-gated; data-subject rights honored; erasure
  via crypto-shred (never deletes audit).
- **Async/events (Art. VII, XIV):** jobs idempotent + retry-safe with DLQ; state changes via outbox; one
  subscriber owns each event.
- **API semantics (Art. X):** machine-readable error codes + correlation IDs; `Idempotency-Key` on
  non-idempotent POSTs; pagination/filter/sort; `/v1`.
- **Frontend (Art. XIX) & a11y/design-system (Art. XVI):** UI consumes `@repo/api-client` +
  `@repo/design-tokens`/`ui-*`; TanStack Query owns server state; WCAG 2.1 AA; light/dark;
  `prefers-reduced-motion`; localized (Art. XV), timezone-correct, INR-aware.
- **Observability (Art. XIII):** traces/logs/metrics with correlation IDs.
- **Audit (Art. II/IX):** sensitive actions write append-only, hash-chained `AuditRecord`s.
- **Gates green:** `pnpm turbo run typecheck lint build && pnpm turbo run test:integration &&
  pnpm test:invariants:gate` and `ci.yml` pass.
