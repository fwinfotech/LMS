# Feature Specification: Auth, Identity & Authorization

**Feature ID:** `008-auth-identity-authorization`
**Status:** Implemented
**Inputs:** `speckit-prompts/008-auth-identity-authorization/specify.md`

> Tech-AGNOSTIC. Describe behavior and outcomes — no framework, DB, HTTP status code, or class names.
> Cross-cutting requirements are inherited from the Definition of Done below; describe only what is
> unique to this feature.

## Summary

People securely create and access their accounts, prove who they are, recover access when locked out,
and manage where they are signed in; what each person may see or do is governed by their role and by
ownership of the specific resource, so no personal data or protected action is ever reachable without
an authorized role.

## User stories (priority order; each independently testable = a viable MVP)

- **P1 (MVP):** As a prospective member, I want to register an account, confirm my email, sign in, and
  sign out, so that I have a private, identity-confirmed way into my organization.
  - Acceptance (Given/When/Then):
    - Given I submit a valid registration, When I confirm via the verification message sent to my
      email, Then my account becomes active and I can sign in.
    - Given an unverified account, When I attempt a protected action, Then I am refused until
      verification completes.
    - Given valid credentials, When I sign in, Then I receive an authenticated session; When I sign
      out, Then that session can no longer act.

- **P2:** As a security-conscious member, I want to recover a forgotten password, so that my account
  stays protected even if my password leaks.
  - Acceptance (Given/When/Then):
    - Given I request a password reset, When I follow the time-limited recovery link and set a new
      password, Then my old password no longer works and all my existing sessions are ended.
  - *(inferred from implementation)* A second authentication factor (MFA/TOTP) was specified (FR-004/
    FR-005) but **deferred**; the shipped slice covers password recovery and session-family revocation
    on reset, not MFA.

- **P3:** As an account owner, I want to see every place I am signed in and revoke them, so that I can
  immediately cut off a lost or stolen device ("sign out everywhere").
  - Acceptance (Given/When/Then):
    - Given multiple active sessions on different devices, When I revoke one (or all), Then the
      revoked session(s) can no longer act within the revocation window.

- **P3:** As an organization administrator, I want to assign and change roles and review who can do
  what, so that access stays aligned to people's responsibilities.
  - Acceptance (Given/When/Then):
    - Given a member's role is changed, When the change is saved, Then their permissions update and
      their existing sessions are ended so the new role takes effect.
    - Given an instructor and a course they do not own, When they attempt to manage that course, Then
      the action is refused; Given a course they own, Then it succeeds.

## Functional requirements

- **FR-001:** The system MUST let a person register with an email and password, and MUST keep the
  account inactive until the email is verified.
- **FR-002:** The system MUST send an email-verification challenge that expires after a defined period
  and can be re-requested; an expired or already-used challenge MUST be rejected.
- **FR-003:** The system MUST authenticate a person by verified credentials and establish an
  authenticated session that the person can end at any time.
- **FR-004:** The system MUST require a successful second authentication factor, when enrolled, before
  granting an authenticated session. *(inferred: deferred — MFA/TOTP not built in this slice.)*
  [NEEDS CLARIFICATION: which second-factor methods are in scope — authenticator-app code, text-message
  code, and/or emailed one-time code]
- **FR-005:** The system MUST let a person enroll, view recovery options for, and remove their second
  factor, providing single-use backup recovery codes at enrollment. *(inferred: deferred with FR-004.)*
- **FR-006:** The system MUST provide password recovery via a time-limited, single-use recovery link,
  and MUST enforce a minimum password strength policy.
- **FR-007:** The system MUST end all of a person's existing sessions when their password is reset or
  changed.
- **FR-008:** The system MUST maintain, per account, a reviewable registry of active sessions showing
  at least device/agent description, address origin, and last-active time.
- **FR-009:** The system MUST let an account owner revoke an individual session or all sessions, after
  which a revoked session can no longer perform any action within a defined revocation window.
- **FR-010:** The system MUST support a layered role model — platform super-administrator, organization
  owner, organization administrator, instructor, learner — where higher roles encompass the authority
  needed to manage lower roles within their scope.
- **FR-011:** The system MUST enforce resource-scoped permissions in addition to roles: an instructor
  may manage only the courses they own, and a learner may access only the content they are enrolled in.
- **FR-012:** The system MUST deny any access to personal data or any protected action when the
  requester lacks an authorized role or the required resource ownership, returning a clear,
  non-leaking refusal.
- **FR-013:** The system MUST let an authorized administrator assign and change a member's role within
  their scope, and MUST end the affected member's sessions when their role changes.
- **FR-014:** The system MUST end a person's sessions, and re-evaluate their permissions on next
  access, whenever their role or password changes.
- **FR-015:** The system MUST consult an entitlement check before granting access to entitlement-gated
  resources, treating access as allowed by default until a paid-access capability is later supplied.
- **FR-016:** The system MUST limit the rate of registration, sign-in, verification, recovery, and
  second-factor attempts to resist guessing and abuse, and MUST lock or cool down an account after
  repeated failures.
- **FR-017:** The system MUST record sensitive identity and access events (sign-in, failed sign-in,
  role change, session revocation, password reset) to the tamper-evident audit trail without exposing
  secrets.
- **FR-018:** The system MUST support an audited administrative act-as / impersonation capability.
  *(inferred: deferred — not built in this slice.)* [NEEDS CLARIFICATION: which roles may impersonate
  which roles, and whether impersonation grants read-only or full action rights]
- **FR-019:** The system MUST scope every account, session, role assignment, and ownership
  relationship to exactly one organization, with no cross-organization access path.

## Key entities (plain-language business concepts)

- **Account:** a person's identity and credentials; has a verification status, a password hash, a role
  assignment, lockout state, and belongs to exactly one organization.
- **Credential:** the secret a person uses to authenticate; stored only in protected (hashed) form,
  with a strength policy and last-changed time. *(folded into Account in the implementation.)*
- **Verification Challenge:** a time-limited, single-use code proving control of an email address
  (used for sign-up confirmation and password recovery); stored hashed.
- **Session:** an active authenticated context for one account on one device, with device description,
  origin address, last-active time, a refresh-token family id, and a revocable/expiry status;
  "sign out everywhere" revokes all of an account's sessions.
- **Role:** a named level of authority (super-administrator, organization owner, organization
  administrator, instructor, learner) granting a ranked baseline set of permissions.
- **Permission / Ability:** the authority to perform a specific action, granted by role and further
  narrowed by resource ownership.
- **Resource Ownership:** the relationship that ties a person to the specific resources (e.g. owned
  courses, enrolled content) they may act on.
- **Entitlement Check:** a yes/no decision on whether an account may access a paid-gated resource,
  default-allow until billing supplies it.
- **Second Factor / Recovery Codes / Impersonation Grant:** *(inferred: deferred — not built.)*

## Success criteria (measurable, user-observable, ZERO technology nouns)

- **SC-001:** A new member can register, verify, and complete first sign-in in no more than 4 distinct
  steps.
- **SC-002:** A normal sign-in completes in 60 seconds or less.
- **SC-003:** A forgotten-password recovery is completed by 95% of attempting users within 5 minutes
  of requesting the link.
- **SC-004:** After "sign out everywhere," 100% of the account's other sessions are unable to act
  within 60 seconds.
- **SC-005:** 100% of attempts by an instructor to manage a course they do not own are refused, and 0
  personal-data records are returned to a requester lacking an authorized role across the test suite.
- **SC-006:** A role change takes effect for the affected member within 60 seconds and ends 100% of
  that member's prior sessions.
- **SC-007:** After 5 consecutive failed sign-in attempts, further attempts on that account are
  throttled or blocked for at least 1 minute.
- **SC-008:** 100% of recorded sensitive identity and access events appear in the audit trail with no
  secret or unredacted personal data exposed.

## Assumptions

- Assumes feature 006 (tenancy & organizations) is delivered (provides the organization to which every
  account, role, and session is scoped, plus the explicit organization context header).
- Assumes the platform foundation provides reusable identity primitives, rate limiting on public-facing
  flows, the tamper-evident audit trail, and a tenant-aware data foundation.
- Default session policy: refresh-token rotation with reuse-detection; replay of a rotated-away token
  revokes the whole token family. Access token short-lived (15m), refresh token long-lived (30d).
  *(inferred from implementation.)* [NEEDS CLARIFICATION: exact idle vs absolute durations and whether
  super-admin sessions get shorter limits]
- Entitlement gating defaults to allow until a billing capability supplies the real check (feature 029,
  delivered via an entitlement registry).
- Email is the primary identifier and recovery channel; alternative sign-in methods are out of scope.
- MFA/TOTP, single-use recovery codes, and audited impersonation were specified but **deferred** from
  this slice. *(inferred.)*

**Implements** AUTH, SEC; **satisfies** Articles V, X, XII (and IV, II/IX).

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
