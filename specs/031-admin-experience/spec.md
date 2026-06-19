# Feature Specification: Admin Experience

**Feature ID:** `031-admin-experience`
**Status:** Implemented
**Inputs:** `speckit-prompts/031-admin-experience/specify.md`

> Tech-AGNOSTIC. Describe behavior and outcomes — no framework, DB, HTTP status code, or class names.
> Cross-cutting requirements are inherited from the Definition of Done below; describe only what is
> unique to this feature.

## Summary

A polished, role-gated internal admin console where an organization's administrators see how their
organization is doing, manage its people and access, review a tamper-evident record of sensitive
actions, run reports, govern outside-system connections, and watch platform health — calm, fast,
accessible, light or dark — so they can operate the platform confidently without ever seeing personal
data they are not entitled to.

## User stories (priority order; each independently testable = a viable MVP)

- **P1 (MVP):** As an organization admin, I want a single admin home that shows my organization's
  headline health and lets me navigate to every admin area, so that I can get oriented and act in one
  place.
  - Acceptance (Given/When/Then):
    - Given I sign in with an admin role, When I open the admin console, Then I land on an overview
      showing my organization's key figures and a navigation to the admin areas (Overview, Reports,
      Audit, Integrations, Organizations, Platform health), with the current organization shown.
    - Given I sign in without an admin role, When I try to open any admin area, Then I am refused and
      shown no admin data.
    - Given every figure on screen, When I read them, Then they reflect only my own organization.

- **P2:** As an organization admin, I want a read-only audit and compliance view of sensitive actions —
  who did what, when — with the ability to drill into an entry and confirm the record is intact, so that
  I can investigate and demonstrate compliance, without personal data being exposed beyond my
  entitlement.
  - Acceptance (Given/When/Then):
    - Given recorded sensitive actions, When I open the audit view, Then I see matching entries scoped
      to my organization with personal data redacted to what I am authorized to view.
    - Given the audit view, When it loads, Then it shows whether the tamper-evident record verifies
      intact, and no entry offers any edit or delete affordance.

- **P2:** As an organization admin, I want to govern outside-system connections — view configured
  integrations and their delivery activity, and manage access keys — so that I can connect and govern
  third-party systems safely.
  - Acceptance (Given/When/Then):
    - Given configured integrations, When I open Integrations, Then I see each connection and can manage
      access keys, with secret values never shown in full after creation (only a non-secret prefix).

- **P3:** As an organization admin, I want to view reports and platform/operational health — completion
  trends, role distribution, and operational indicators — so that I can steer outcomes and triage
  problems.
  - Acceptance (Given/When/Then):
    - Given reporting data exists, When I open Reports, Then I see the available reports for my
      organization (e.g. completion by course).
    - Given the platform is running, When I open the overview, Then I see current operational indicators
      (background-work and processing signals) alongside the headline figures.
    - Given data-retention is configured, When I open Retention, Then I see the policy showing which data
      classes are purgeable and which are never purged.

## Functional requirements

- **FR-001:** The system MUST present admins a single console whose every area is reachable from a
  persistent navigation, with the current organization always visible.
- **FR-002:** The system MUST allow access to the admin console, and to each area within it, only to
  authenticated admins, redirecting everyone else away without revealing admin data; the server enforces
  the real authorization and the UI adds no client-side trust.
- **FR-003:** The system MUST present an organization overview of headline figures (operational/platform
  health and role distribution) computed from only the viewer's organization.
- **FR-004:** The system MUST present reports for the organization (at least completion by course) drawn
  from the analytics source of truth.
- **FR-005:** The system MUST present a read-only view of sensitive-action records, scoped to the
  viewer's organization, with personal data redacted to what the viewer is authorized to see.
- **FR-006:** The system MUST prevent any editing or deletion of sensitive-action records from the
  console (no mutate affordance exists), and MUST surface whether the tamper-evident record verifies
  intact.
- **FR-007:** The system MUST present configured outside-system connections (webhook endpoints) and let
  admins view/manage access keys without ever revealing a secret value in full after it is created (only
  a non-secret prefix is shown).
- **FR-008:** The system MUST present the data-retention policy showing per-class purge windows and the
  data classes that are never purged.
- **FR-009:** The system MUST present clear empty, loading, and error states for every area, and MUST
  surface a refused/expired session as a recoverable redirect to sign-in rather than a dead end.
- **FR-010:** The system MUST present figures, dates, and amounts in the viewer's language, timezone, and
  locale-appropriate number formatting.
- **FR-011:** The system MUST be operable by keyboard and assistive technology throughout, offer light
  and dark appearance, and reduce motion when the viewer prefers it.
- **FR-012:** The system MUST keep displayed data current by re-reading from the source of truth (server
  state owned by the query cache) rather than duplicating it into a separate client store.
- *(mark ambiguities)* [NEEDS CLARIFICATION: which admin areas and reports are in the first-release MVP
  versus later — the built console ships Overview, Reports, Audit, Integrations, Organizations, and
  Retention; Users/Access-&-Roles editing and report export UX described in the source prompt are
  follow-ups (inferred).]
- *(mark ambiguities)* [NEEDS CLARIFICATION: exact redaction rules per admin role for audit, reports, and
  people views — redaction is server-enforced; the UI displays only what the API returns (inferred).]
- *(mark ambiguities)* [NEEDS CLARIFICATION: whether a platform super-admin / cross-organization view is
  in scope here or deferred — the console is framed per-organization.]

## Key entities (plain-language business concepts)

- **Admin console:** the role-gated internal application an organization's administrators use; presents
  the areas below for exactly one organization at a time.
- **Admin area:** a navigable section of the console (Overview, Reports, Audit, Integrations,
  Organizations, Retention), governed by the viewer's session.
- **Organization context:** the current organization the admin is operating within, applied to every
  figure and request.
- **Health indicator (overview):** an operational/platform measure (e.g. background-work and processing
  signals) and role-distribution breakdown for the organization.
- **Report:** a named collection of figures for the organization (e.g. completion by course).
- **Sensitive-action record (audit view):** a read-only, tamper-evident entry describing who did what
  and when, with personal data redacted to the viewer's entitlement; accompanied by a chain-verify
  result.
- **Integration / access key:** a configured outside-system connection (webhook endpoint) and its
  managed credentials, whose secret values are never shown in full after creation (only a prefix).
- **Retention policy:** the declaration of which data classes are purgeable (with windows) and which are
  never purged (append-only audit/consent).

## Success criteria (measurable, user-observable, ZERO technology nouns)

- **SC-001:** A signed-in admin reaches any admin area from the overview in 1 navigation step, with each
  area rendering its first meaningful content quickly for an organization of up to 100,000 people.
- **SC-002:** 100% of admin areas refuse non-authenticated users and reveal zero admin data.
- **SC-003:** 100% of figures, lists, audit entries, reports, and health data reflect only the viewer's
  own organization.
- **SC-004:** 0 instances of personal data shown beyond the viewer's entitlement in any audit, report, or
  health view (the UI displays only redacted data the server returns).
- **SC-005:** 0 successful attempts to edit or delete a sensitive-action record from the console (no such
  affordance exists), and the audit view reports whether the record verifies intact.
- **SC-006:** No integration access-key secret value is ever displayed in full after creation (only a
  non-secret prefix is shown).
- **SC-007:** Every interactive screen is operable by keyboard, in both light and dark appearance, and
  honors reduced-motion.
- **SC-008:** When a session is missing or expired, every admin area redirects to sign-in rather than
  dead-ending.

## Assumptions

- Assumes feature 005 (frontend foundation) is delivered (admin application shell, navigation,
  access-protected screens, auth-aware transport with refresh, theming and i18n scaffolding, design
  system consumption).
- Assumes feature 008 (auth, identity & authorization) is delivered (sign-in, role model,
  resource-scoped permissions, sessions/revocation).
- Assumes feature 025 (audit logging) is delivered (the tamper-evident, append-only, hash-chained record
  and its redaction-aware lookup the Audit view reads, plus chain verify).
- Assumes feature 027 (analytics & reporting) is delivered (overview figures, reports, and
  platform-health indicators the Overview and Reports views render).
- Assumes feature 028 (integrations & webhooks) is delivered (configured connections and access-key
  management the Integrations area presents).
- Assumes feature 026 (data-lifecycle & retention) is delivered (the retention policy the Retention area
  presents).
- This console is framed per-organization; any cross-organization super-admin surface is out of scope
  here. This feature is a presentation-layer assembly: it introduces no new business rules — all data and
  actions are served by the features above and the UI adds zero client-side trust.

**Implements** UX-A, A11Y; **satisfies** Articles XVI, XIX (and honors IV/V/VI, X, XI, XV, XVII).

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
