# Feature Specification: Paid Entitlement Resolver

**Feature ID:** `039-entitlement-resolver-billing`
**Status:** Draft
**Inputs:** `speckit-prompts/039-entitlement-resolver-billing/specify.md`

> Tech-AGNOSTIC. Describe behavior and outcomes — no framework, DB, HTTP status code, or class names.
> Cross-cutting requirements are inherited from the Definition of Done below; describe only what is
> unique to this feature.

## Summary

Make "does this account hold a paid entitlement to this resource?" a first-class, lifecycle-managed
fact: a single resolver that answers from an account's purchases, subscriptions, and seat grants, fills
the entitlement provider point the platform already consults, and is granted and revoked as money moves —
so a paid course opens the instant a payment succeeds and closes the instant it is refunded, expires, or
is cancelled, with no place left where the answer is silently *allow*.

> **Context (why this slice exists):** feature 008 introduced an entitlement check that is **default-
> allow** until a real provider is supplied, and feature 015 consults that decision before completing an
> enrollment; feature 035 made that decision an explicit, switchable guard that **defers entirely to a
> real entitlement provider once one exists**. Feature 029 (billing) already registers a *derived* check
> (free course, active covering subscription, or paid course invoice) into that decision point — but the
> answer is computed implicitly with **no explicit entitlement record, no granted/revoked lifecycle, no
> signal when access opens or closes, and no seat-grant path**. This slice closes that gap: it makes the
> entitlement an explicit, revocable grant with a lifecycle, becomes the real provider the 035 guard and
> 008 registry defer to, and is the resolver 015 consults so paid courses deny without entitlement. It
> extends 029 (which still owns purchases, prices, subscriptions, and exactly-once money) and supersedes
> the interim derived check.

## Clarifications

### Session 2026-06-20

- Q: When an entitlement that backed an existing enrollment is revoked, does revocation also **withdraw**
  the active enrollment, or only close content access while preserving the enrollment record? → A:
  **Revocation closes paid-content access immediately but preserves the enrollment record** (status set
  to access-suspended, not withdrawn); re-granting any covering source restores access without
  re-enrolling (preserves learner progress and history; withdrawal is a separate, explicit action).
- Q: Is there a grace window on subscription expiry, or does access close immediately at period end? → A:
  **Configurable grace window, default 0 (immediate close at period end)**; fail-closed default so paid
  access never leaks past what was paid for, while operators can opt into a dunning-style grace period.
- Q: Does refunding part of a multi-resource purchase revoke only the refunded resource's entitlement, or
  the whole purchase's? → A: **Revoke only the entitlements for the specifically refunded resource(s)**;
  a full refund revokes the whole purchase's entitlements. Effect is scoped to what was actually refunded
  so unrefunded resources stay accessible (refund line items come from feature 029).
- Q: Are seat grants in scope for the first slice, or deferred until a B2B seat-purchase flow exists? → A:
  **Seat-grant source and its grant/revoke lifecycle are in scope** (P4 ships as a thin slice via the
  administrative seat-grant path); only the B2B seat-block **purchase** flow is deferred to feature 029.
- Q: How long does the resolver cache or stale an entitlement answer before reflecting a grant/revoke? →
  A: **The resolver answers from the live entitlement state with no positive caching** (grants and
  revocations take effect immediately, satisfying SC-002/SC-003); any read-through optimization MUST be
  invalidated on the grant/revoke transition.

## User stories (priority order; each independently testable = a viable MVP)

- **P1 (MVP — learner):** As a learner, I want a paid course to open the moment my payment succeeds and
  to stay open only while my purchase or subscription remains valid, so that I get exactly the access I
  paid for — no more, no less.
  - Acceptance (Given/When/Then):
    - **Given** I have no entitlement to a paid course, **When** I try to enroll in or open it, **Then**
      access is refused with a specific reason that names "no entitlement", distinct from "not enrolled"
      and "not authorized".
    - **Given** my payment for that course succeeds, **When** the entitlement is granted, **Then** I can
      enroll in and open the course's content, and that access holds for as long as my entitlement is
      live.
    - **Given** a free course (no paid offering), **When** I enroll or open it, **Then** the resolver
      never constrains it — access proceeds by default.

- **P2 (learner / platform):** As a learner whose access ends — a refund, a lapsed or cancelled
  subscription — I want my paid access to close promptly and predictably, so that revocation is honest
  and the platform never bills-then-leaks or grants-then-confuses.
  - Acceptance (Given/When/Then):
    - **Given** I hold a live entitlement from a paid course purchase, **When** that purchase is
      refunded, **Then** the entitlement is revoked and I can no longer open the course's paid content.
    - **Given** I hold a live entitlement from a subscription, **When** the subscription expires or is
      cancelled, **Then** the entitlement covering its courses is revoked and access closes.
    - **Given** I still hold another live entitlement to the same course (e.g. a separate purchase),
      **When** one source is revoked, **Then** access remains open as long as any live entitlement covers
      the course.

- **P3 (integration — the platform's access decision):** As the entitlement decision point the platform
  already consults (008 registry / 035 guard), I want one real resolver to defer to, so that enrollment
  and content access need no change at their call sites and the interim default-allow/derived behavior is
  fully replaced.
  - Acceptance (Given/When/Then):
    - **Given** this resolver is supplied, **When** any entitlement decision is made, **Then** the
      platform defers entirely to it, the prior default-allow fallback no longer grants paid content, and
      enrollment and content access consult the same answer.

- **P4 (organization administrator — seat grants):** As an organization administrator who has bought a
  block of seats, I want to assign and revoke a seat for a learner, so that an entitlement holds for as
  long as that learner occupies a seat.
  - Acceptance (Given/When/Then):
    - **Given** my organization holds available seats for a course or plan, **When** I assign one to a
      learner in my organization, **Then** that learner gains a live entitlement to the covered content.
    - **Given** a learner occupying a seat, **When** I revoke their seat, **Then** their entitlement from
      that seat is revoked and access closes unless another source still covers it.
  - *Scope note:* the seat-grant source is modeled in the entitlement domain in this slice (Entitlement
    source and grant/revoke lifecycle treat a seat identically to a purchase or subscription), but the
    B2B seat-block **purchase** flow is owned by feature 029 and is out of scope here. Until that flow
    exists, seat assignment/revocation is exercised via the administrative seat-grant path, so P4 ships
    as a thin, independently testable slice rather than being deferred.

## Functional requirements

- **FR-001:** The system MUST resolve, for a given account and resource within one organization, whether
  the account holds a **live paid entitlement**, returning a yes/no answer with a specific reason when no.
- **FR-002:** The system MUST derive a live entitlement from any of three sources: a **purchase** (a paid
  course offering settled by the account), a **subscription** (active, unexpired, whose plan covers the
  resource), or a **seat grant** (an organization-held allocation assigned to the account). Holding any
  one live source MUST be sufficient to grant.
- **FR-003:** The system MUST treat a resource with **no paid offering as free** and never constrain it —
  the resolver only ever governs resources that carry a paid offering, preserving default-allow for
  un-priced resources.
- **FR-004:** The system MUST **grant** an entitlement when its source becomes valid — a payment
  succeeds, a subscription activates, or a seat is assigned — and MUST do so **exactly once** per source
  becoming valid, even if the triggering signal is delivered more than once.
- **FR-005:** The system MUST **revoke** an entitlement when its source ceases to be valid — a purchase is
  refunded, a subscription expires or is cancelled, or a seat is revoked — and after revocation MUST
  answer "not entitled" for that source, exactly once per source becoming invalid.
- **FR-006:** When multiple sources cover the same resource, the system MUST keep access open while **any
  one** source remains live, and MUST close access only when **no** live source remains.
- **FR-007:** The system MUST be the **real entitlement provider** that the platform's single entitlement
  decision point defers to, such that supplying it requires **no change at the enrollment or
  content-access call sites** and removes the interim default-allow/derived behavior for priced resources.
- **FR-008:** Enrollment (feature 015) MUST consult this resolver before completing enrollment in a paid
  resource and MUST **refuse** with the specific "no entitlement" reason when none is held; a free
  resource MUST remain enrollable without consulting a paid source.
- **FR-009:** The system MUST announce each entitlement **granted** and **revoked** transition as a
  business event, owned in one place and emitted exactly once per transition, so downstream capabilities
  (access, notifications, progress) react without this feature contacting them directly.
- **FR-010:** The system MUST keep every entitlement, its source, and its resource scoped to **exactly one
  organization**, and MUST never let a source in one organization grant access in another.
- **FR-011:** The system MUST contain **no pricing, checkout, settlement, or refund logic of its own** —
  purchases, prices, subscriptions, and exactly-once money remain owned by feature 029; this feature only
  resolves and tracks the resulting entitlement.
- **FR-012:** The system MUST record sensitive entitlement actions (a grant, a revocation, a seat
  assignment or revocation) as a reviewable, tamper-evident administrative event attributable to the
  cause or acting principal.
- **FR-013:** When an entitlement that backed an existing enrollment is revoked and no other live source
  covers the resource, the system MUST immediately close the learner's access to the resource's paid
  content while **preserving the enrollment record** (marking it access-suspended rather than withdrawn),
  so that learner progress and history are retained and access is restored automatically if any covering
  source is later re-granted; withdrawal of the enrollment remains a separate, explicit action.
- **FR-014:** At the boundary of a subscription period, the system MUST close access at period end subject
  to a **configurable grace window whose default is zero (immediate close)**; while a non-zero grace
  window is configured, the entitlement remains live until the window elapses, after which it is revoked.
  The fail-closed default ensures paid access never extends past the paid period unless an operator
  explicitly opts into a grace period.
- **FR-015:** When a single purchase covered more than one resource and only part of it is refunded, the
  system MUST revoke **only the entitlements for the specifically refunded resource(s)** and leave
  entitlements for unrefunded resources live; a full refund of the purchase MUST revoke all of its
  entitlements. The system relies on feature 029's refund line items to identify which resources were
  refunded.

## Key entities (plain-language business concepts)

- **Entitlement:** an account's live right to access one paid resource within one organization, derived
  from a source; has a state (live or revoked), the time it was granted, the time it was revoked, and the
  source that backs it. An account may hold more than one entitlement to the same resource.
- **Entitlement source:** the reason an entitlement exists — a **purchase** (a settled paid course
  offering), a **subscription** (active, unexpired, covering the resource), or a **seat grant** (an
  organization allocation assigned to the account). Each source has its own validity condition.
- **Resolution (decision):** the yes/no answer (with a reason when no) to "does this account hold a live
  entitlement to this resource?", made at one reusable point and consulted by enrollment and content
  access; the real provider the platform's entitlement decision point defers to.
- **Seat grant:** an organization-held allocation (a block bought for a course or plan) of which one seat
  may be assigned to a learner, granting them an entitlement while occupied and revoking it when released.
- **Entitlement transition (event):** the announcement that an entitlement was **granted** or **revoked**,
  consumed by other capabilities rather than produced for direct use.

## Success criteria (measurable, user-observable, ZERO technology nouns)

- **SC-001:** A paid resource is enrollable and openable only when the account holds a live entitlement,
  and refused with a specific "no entitlement" reason otherwise — 100% of the time across the test suite.
- **SC-002:** A successful payment opens access to the paid resource it covers immediately on confirmation
  (the access answer flips to yes the moment the entitlement is granted), in 100% of cases.
- **SC-003:** A refund, a lapsed subscription, or a revoked seat closes access to the covered resource —
  the access answer flips to no — and 0 revoked sources continue to grant access across the test suite.
- **SC-004:** While any one live source covers a resource, access stays open; access closes only when the
  last live source is gone — proven for every multi-source combination in the test suite.
- **SC-005:** Each grant and each revocation produces exactly one transition announcement — 0 duplicates
  and 0 missed transitions — even when the triggering signal arrives more than once.
- **SC-006:** A free resource is never constrained by the resolver — 100% of free resources remain
  enrollable and openable with no paid source consulted.
- **SC-007:** 0 entitlements are ever read, granted, or revoked across organizations; an entitlement, its
  source, and its resource always share exactly one organization (proven by the invariant gate).
- **SC-008:** Once this resolver is supplied, the prior default-allow fallback grants 0 paid resources;
  the platform defers to this resolver in 100% of entitlement decisions for priced resources.

## Assumptions

- Assumes feature 029 (billing & payments) is delivered (owns plans, products, subscriptions, invoices,
  payments, exactly-once settlement, and refunds; this feature consumes those outcomes and supersedes the
  interim *derived* entitlement check 029 registered, without taking over money operations).
- Assumes feature 008 (auth, identity & authorization) is delivered (introduced the default-allow
  entitlement check and the registry indirection this resolver fills, so the platform defers to a real
  provider without inverting the layering).
- Assumes feature 035 (entitlement guard) is delivered (made the entitlement decision explicit and
  switchable and specified that, once a real provider exists, the guard defers to it entirely — this is
  that provider).
- Assumes feature 015 (enrollment & access) is delivered (consults the access-entitlement decision at
  enrollment and is the authority gating course content; this resolver is the decision it consults).
- Assumes feature 006 (tenancy & organizations) provides the organization every entitlement, source, and
  resource is scoped to, and feature 003 (jobs & events foundation) provides the transactional outbox the
  granted/revoked transitions are announced through exactly once; feature 007 (i18n) provides localized
  refusal messages.
- Prior open questions are now resolved in Clarifications and the FRs they touch: revocation closes
  access but preserves the enrollment record (FR-013), subscription expiry closes access immediately by
  default with an operator-configurable grace window (FR-014), partial refunds revoke only the refunded
  resource's entitlements (FR-015), and the seat-grant source ships in this slice while the B2B
  seat-block purchase flow stays with feature 029 (P4).

**Implements** ENTITLE-REAL (extends 029; fills the 008/035 provider port; consumed by 015);
**satisfies** Articles IV, V, VII, X, XIV.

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
