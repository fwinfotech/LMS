# Feature Specification: Data Lifecycle & Retention

**Feature ID:** `026-data-lifecycle-retention`
**Status:** Implemented
**Inputs:** `speckit-prompts/026-data-lifecycle-retention/specify.md`

> Tech-AGNOSTIC. Describe behavior and outcomes — no framework, DB, HTTP status code, or class names.
> Cross-cutting requirements are inherited from the Definition of Done below; describe only what is
> unique to this feature.

## Summary

Data on the platform follows a defined lifecycle from creation to disposal: items users remove are
hidden immediately but stay recoverable for a grace period, each class of data is kept only for its
defined retention window and then permanently disposed of on a schedule, an organization that leaves
can take a complete copy of everything it owned, and personal-data erasure renders that data
unrecoverable while the tamper-evident compliance history is preserved — so the platform keeps data no
longer than it should, honors departures cleanly, and stays compliant with data-protection law.

## User stories (priority order; each independently testable = a viable MVP)

- **P1 (MVP):** As an organization administrator, I want data my people remove to be hidden immediately
  but recoverable for a defined grace period before it is permanently disposed of, so that accidental
  deletions can be undone while old data does not linger forever.
  - Acceptance (Given/When/Then):
    - Given a record is removed by an authorized person, When the removal completes, Then the record
      stops appearing in any list, search result, or detail view across the platform, yet still exists
      in a recoverable state.
    - Given a record is in its recoverable grace period, When an authorized administrator restores it,
      Then it reappears intact wherever it appeared before, with no duplication.
    - Given a record's grace period has elapsed, When the scheduled disposal runs, Then the record's
      data is permanently disposed of and can no longer be restored.

- **P2:** As a compliance owner, I want every class of data to be kept only for its defined retention
  window and then permanently disposed of on a regular, automatic schedule, so that the platform never
  holds data longer than policy or law allows.
  - Acceptance (Given/When/Then):
    - Given a retention window is defined for a class of data, When an item of that class becomes older
      than its window, Then the scheduled disposal selects it and permanently disposes of it, leaving
      the tamper-evident compliance history intact.
    - Given the disposal schedule runs repeatedly or overlaps, When the same item would be selected
      more than once, Then it is disposed of at most once and the run never corrupts or double-processes
      data.
    - Given an item is still inside its retention window, When the disposal runs, Then that item is left
      untouched.

- **P3:** As an organization administrator leaving the platform, I want a complete, machine-readable
  copy of everything my organization owned and an orderly offboarding, so that we can take our data with
  us and have it removed afterwards.
  - Acceptance (Given/When/Then):
    - Given an authorized administrator requests offboarding, When the export is fulfilled, Then a
      complete, structured copy of all data belonging to that organization is produced within the
      stated time window, with a manifest of what it contains.
    - Given the offboarding export has been delivered and confirmed, When disposal proceeds, Then the
      organization's data is permanently disposed of while the compliance/audit history of who-did-what
      is preserved.

## Functional requirements

- **FR-001:** The system MUST hide any soft-removed record from all lists, searches, detail views, and
  counts immediately upon removal, while keeping it recoverable.
- **FR-002:** The system MUST allow an authorized administrator to restore a soft-removed record to its
  prior state, without duplication, at any time within its grace period.
- **FR-003:** The system MUST permanently dispose of soft-removed records once their grace period
  elapses, after which restoration is no longer possible.
- **FR-004:** The system MUST hold a configurable retention window per class of data and MUST apply each
  window independently.
- **FR-005:** The system MUST run a scheduled, automatic disposal that selects items past their
  retention window and permanently disposes of them, on a defined cadence.
- **FR-006:** The system MUST ensure each candidate item is selected and disposed of at most once, so
  that repeated, overlapping, or interrupted disposal runs never double-process, corrupt, or skip data.
- **FR-007:** The system MUST leave any item still inside its retention window untouched by disposal.
- **FR-008:** The system MUST produce, on authorized request, a complete and machine-readable copy of
  all data belonging to a single organization, accompanied by a manifest describing its contents.
- **FR-009:** The system MUST permanently dispose of an organization's data on offboarding only after
  its export has been produced and confirmed, while preserving the tamper-evident compliance and audit
  history.
- **FR-010:** The system MUST execute personal-data erasure so the personal data becomes permanently
  unrecoverable while the append-only compliance/audit history is preserved, and MUST coordinate with
  the platform's data-rights erasure handling so the two never conflict.
- **FR-011:** The system MUST keep every soft-removal, restoration, retention window, disposal action,
  offboarding export, and erasure scoped to a single organization, with no cross-organization
  visibility or effect.
- **FR-012:** The system MUST record each disposal, restoration, offboarding export, and erasure as a
  sensitive action in the tamper-evident audit history, without exposing the personal data itself.
- **FR-013:** The system MUST never permanently dispose of or overwrite any record that the compliance
  history must retain, and MUST refuse any disposal that would do so.
- **FR-014:** The system MUST allow an administrator to preview which data classes and windows a
  disposal run would apply before it runs, and to see the per-class outcome after it runs.
- **FR-015:** The retention window per data class, and the grace period for recoverable removal, MUST be
  defined as policy inputs. *(Resolved in implementation: per-class default windows — media 30d,
  authoring [course/lesson/assessment] 90d, profile 180d, identity 180d, tenant [departments/tenant]
  365d — declared as the single policy source of truth; the soft-delete grace period is the same window
  applied to each class.)*
- **FR-016:** The disposal schedule MUST run on a defined cadence. *(Resolved in implementation: a
  scheduled, off-peak background tick triggers the purge; the same operation is also invocable on demand
  by a platform administrator.)*
- **FR-017:** The offboarding export MUST be produced in an agreed structured format. *(Resolved in
  implementation: a per-table row-count manifest covering every table the organization owns is produced
  as the structured export descriptor.)*
- **FR-018:** The erasure-to-audit reconciliation outcome MUST be explicitly confirmable. *(Resolved in
  implementation: append-only stores are structurally excluded from every disposal plan, both in code
  and by database triggers, and an invariant test proves the audit trail survives a purge past any
  window — evidencing that erasure/retention coexist with the tamper-evident history.)*

## Key entities (plain-language business concepts)

- **Removable record:** any item that supports soft removal — carries a removed-at marker; belongs to
  one organization; hidden once removed, recoverable until its window elapses.
- **Retention policy:** the single rulebook binding each class of data to how long its removed items are
  kept before disposal, and the list of stores that must never be disposed of.
- **Disposal run:** one execution that selects past-window removed items, disposes of them at most once
  in bounded batches, and reports what it affected per data class.
- **Offboarding request:** an organization's departure — produces an export manifest, then soft-removes
  the organization root so its data enters the retention window.
- **Data export package:** the complete, structured account of an organization's data — a manifest of
  per-table counts across every store the organization owns.
- **Erasure action:** the disposal of an individual's personal data that renders it unrecoverable while
  preserving the compliance history; coordinated with the platform's data-rights handling (feature 009).
- **Compliance-retained record:** data the tamper-evident history must keep (audit and consent history),
  which disposal must never destroy.

## Success criteria (measurable, user-observable, ZERO technology nouns)

- **SC-001:** 100% of soft-removed records disappear from every view within 1 second of removal while
  remaining recoverable for their full grace period.
- **SC-002:** An authorized administrator can restore a soft-removed record in 3 steps or fewer, with
  zero duplicates created across 100% of restorations.
- **SC-003:** 100% of items past their retention window are permanently disposed of by the next
  scheduled run, and 0 items still inside their window are ever disposed of.
- **SC-004:** Repeated or overlapping disposal runs dispose of each candidate at most once, with 0
  double-processing or corruption events across all test scenarios.
- **SC-005:** An organization-offboarding export is produced complete within 7 days, with at least 99%
  of requests fulfilled in that window and a manifest that accounts for 100% of exported data classes.
- **SC-006:** 100% of erasure actions render the personal data unrecoverable while preserving 100% of
  the compliance/audit history entries, with 0 audit rows destroyed.
- **SC-007:** 100% of disposal, restoration, offboarding, and erasure actions are recorded as sensitive
  actions in the tamper-evident history, with 0 instances of personal data exposed in those records.

## Assumptions

- Assumes feature 002 is delivered (provides the soft-delete convention, append-only storage for audit
  and consent history, and scheduled background-processing primitives).
- Assumes feature 009 is delivered (provides the consent ledger, data-subject erasure handling, and the
  make-personal-data-permanently-unreadable technique this feature coordinates with so the two erasure
  paths never conflict).
- Assumes feature 025 is delivered (provides the tamper-evident, hash-chained append-only audit history
  that disposal must preserve and into which lifecycle actions are recorded).
- Assumes feature 008 is delivered (provides authenticated identity, organization context, roles, and
  resource-scoped authorization — platform-administrator gating for purge/offboarding, administrator
  gating for policy review).
- Assumes feature 006 is delivered (provides the organization boundary used to scope retention,
  offboarding, and disposal).
- Erasure is achieved by making personal data permanently unreadable (crypto-shred + pseudonymize, owned
  by 009) rather than by deleting compliance/audit history, so the append-only history and the right to
  erasure coexist.
- *(inferred)* Restore (FR-002) and the in-window erasure path (FR-010) are realized by reusing the
  feature-002 soft-delete convention and the feature-009 erasure primitive respectively; this feature
  owns the retention windows, the scheduled purge, offboarding, and the never-purge guard.

**Implements** RET; **satisfies** Articles VI, IX.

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
