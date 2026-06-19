# Feature Specification: Entitlement Guard (Fail-Closed for Paid Content)

**Feature ID:** `035-entitlement-guard`
**Status:** Draft
**Inputs:** `speckit-prompts/035-entitlement-guard/specify.md`

> Tech-AGNOSTIC. Describe behavior and outcomes — no framework, DB, HTTP status code, or class names.
> Cross-cutting requirements are inherited from the Definition of Done below; describe only what is
> unique to this feature.

## Summary

Make the platform's "is this learner entitled to this resource?" decision **explicit, observable, and
switchable** before billing (feature 029) is wired. Today that decision defaults to *allow*, so every
paid-marked course is effectively free with no guard, no signal, and no way to fail closed. This slice
adds a single entitlement decision point that can be configured to **deny access to paid-marked
resources when no real entitlement provider is present**, emits an alarmable signal whenever the
default-allow fallback grants paid content, and is the exact point that billing later fills — so the
move from "interim guard" to "real entitlements" needs no change at the call sites.

> **Context (why this slice exists):** feature 008 introduced an entitlement check that is **default-
> allow until 029 supplies it**, and feature 015 consults that default-allow access-entitlement port
> for enrollment; course-content access depends on the same decision. Until 029 ships, a deployment
> exposes all paid courses for free with no interim guard or feature flag — a cross-cutting security/
> correctness gap. This slice is an interim safety guard, explicitly superseded by 029's real resolver.

## Clarifications

### Session 2026-06-20

- Q: Before billing (029) is wired, what should the default fallback be for paid-marked courses? → A:
  **Environment-driven default — `allow` in non-production, `deny paid-marked resources` in
  production** — and operator-overridable. Production fails closed automatically (paid content is never
  silently free); local/dev keeps today's allow behavior.
- Q: Where does the paid/free marking authoritatively live prior to 029? → A: A **minimal
  access-requirement attribute on the course** (owned by courses / feature 011), defaulting to *free*;
  feature 029 later enriches it with real pricing/entitlements.

## User stories (priority order; each independently testable = a viable MVP)

- **P1 (MVP — operator):** As a platform operator, I want to choose how an unfilled entitlement decision
  resolves — allow (today's behavior, fine for free/early environments) or **deny paid-marked
  resources** — so that a production deployment never silently exposes paid content for free.
  - Acceptance (Given/When/Then):
    - **Given** no real entitlement provider is configured and the guard is in deny mode, **When** a
      learner tries to enroll in or open a course marked paid, **Then** access is refused with a
      specific, machine-readable "entitlement unavailable" reason and a localized message.
    - **Given** the same situation but the guard is in allow mode, **When** the learner enrolls or opens
      the course, **Then** access proceeds exactly as today.
    - **Given** the resource is free (not paid-marked), **When** the learner enrolls or opens it,
      **Then** the guard never constrains it, in either mode.

- **P2 (operator / observability):** As a platform operator, I want every default-allow grant of a
  paid-marked resource to be observable, so that a mis-wired or not-yet-wired billing integration is
  detected before it leaks revenue.
  - Acceptance (Given/When/Then):
    - **Given** the guard is in allow mode with no real provider, **When** it grants access to a
      paid-marked resource via the fallback, **Then** it emits exactly one observable, alarmable signal
      recording that a paid resource was granted by fallback (without leaking PII).

- **P3 (learner):** As a learner, I want a clear, honest message when paid content is unavailable because
  purchasing is not yet possible, rather than being granted access and later having it revoked.
  - Acceptance: in deny mode, the refusal reason is specific and localized, distinguishable from
    "not enrolled" or "not authorized".

- **P4 (integration):** As the billing capability (029), I want a single decision point to fill, so that
  supplying real entitlements requires no change at enrollment or content-access call sites.
  - Acceptance (Given/When/Then):
    - **Given** a real entitlement provider is configured, **When** any entitlement decision is made,
      **Then** the guard defers entirely to that provider, the fallback no longer applies, and both
      enrollment and content-access consult the same decision.

## Functional requirements

- **FR-001:** The system MUST resolve entitlement at a **single, reusable decision point** consulted by
  both enrollment (feature 015) and course-content access, so there is exactly one place the decision
  is made.
- **FR-002:** The system MUST distinguish **paid-gated** resources from free ones (a course's access
  requirement) so the guard only ever constrains paid-marked resources.
- **FR-003:** The system MUST support a configured **fallback policy** used when no real entitlement
  provider is present: `allow` (current behavior) or `deny paid-marked resources`. The default MUST be
  **environment-driven — `allow` in non-production and `deny paid-marked resources` in production** —
  so production fails closed automatically, while remaining explicitly operator-overridable and
  documented.
- **FR-004:** In deny mode with no real provider, the system MUST refuse enrollment in, and access to,
  a paid-marked resource with a **specific machine-readable reason** and a localized message, and MUST
  never silently allow it.
- **FR-005:** The system MUST emit an **observable, alarmable signal** every time the fallback grants
  access to a paid-marked resource (count plus structured log), so that free exposure of paid content
  is detectable; the signal MUST NOT contain secrets or unredacted PII.
- **FR-006:** The system MUST **defer entirely to a real entitlement provider** once one is configured
  (filled by feature 029), with no behavioral change required at the enrollment or content-access call
  sites and no fallback grants occurring while a provider is present.
- **FR-007:** The system MUST keep every entitlement decision **tenant-scoped** and never grant access
  to a paid-marked resource across organization boundaries.
- **FR-008:** The guard MUST contain **no payment or pricing logic** — it only governs the default
  decision and delegates to the real provider; purchases, prices, and entitlements remain owned by
  feature 029.

## Key entities (plain-language business concepts)

- **Entitlement decision:** the yes/no answer (with a reason when no) to "may this account access this
  resource?", made at one reusable point and consumed by enrollment and content access.
- **Access requirement:** a course's marking as free or paid-gated, which determines whether the guard
  constrains access to it.
- **Fallback policy:** the configured behavior — allow, or deny paid-marked resources — used only when
  no real entitlement provider is present.
- **Entitlement provider (port):** the real entitlement source, absent today and filled by feature 029;
  when present, the guard defers to it entirely.

## Success criteria (measurable, user-observable, ZERO technology nouns)

- **SC-001:** With deny mode and no real provider, 0 paid-marked resources are enrollable or accessible
  across the test suite, while 100% of free resources remain enrollable/accessible.
- **SC-002:** With a real provider configured, the guard defers to it in 100% of decisions and 0
  fallback grants occur.
- **SC-003:** Every fallback grant of a paid-marked resource produces exactly one observable signal —
  no missed grants and no duplicate signals — across the test suite.
- **SC-004:** 0 cross-organization entitlement grants occur across the full test suite.
- **SC-005:** 100% of deny-mode refusals carry a specific reason distinguishable from "not enrolled" and
  "not authorized".

## Assumptions

- Assumes feature 008 (auth, identity & authorization) is delivered (introduced the default-allow
  entitlement check this slice makes explicit and switchable).
- Assumes feature 015 (enrollments & access) is delivered (consults the access-entitlement decision at
  enrollment; this slice routes that consultation through the single guarded decision point, alongside
  course-content access).
- Assumes a course carries an **access requirement** (free vs paid-gated) as a minimal attribute owned
  by courses (feature 011), defaulting to *free*; feature 029 later enriches it with real
  pricing/entitlements (see Clarifications).
- Assumes feature 029 (billing & payments) will fill the entitlement provider; this slice is an interim
  safety guard explicitly superseded by 029's real resolver and removes no behavior 029 then relies on.
- Assumes features 006 (tenancy) and 007 (i18n) provide organization scope and localized refusal
  messages.

**Implements** AUTHZ (extends 008/015); **satisfies** Articles IV, V, X, XIII.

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
