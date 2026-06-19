# Feature Specification: DPDP Erasure & Export Completeness

**Feature ID:** `037-dpdp-erasure-completeness`
**Status:** Draft
**Inputs:** `speckit-prompts/037-dpdp-erasure-completeness/specify.md`

> Tech-AGNOSTIC. Describe behavior and outcomes — no framework, DB, HTTP status code, or class names.
> Cross-cutting requirements are inherited from the Definition of Done below; describe only what is
> unique to this feature.

## Summary

Guarantee that when a person asks for a copy of their data or for their data to be erased, the request
covers **every** part of the platform that holds personal data about them — not just the parts that
happened to opt in — fulfil those requests as durable background work that never half-completes, and
reconcile erasure with the permanent compliance trail so a person disappears from view while the
tamper-evident record of who-did-what survives intact.

> **Context (why this slice exists):** Feature 009 (consent & compliance) established data-subject
> export and erasure and the idea of a per-feature data provider/eraser, but it fans out only across the
> features that registered one — in practice the consent ledger and the user profile — leaving
> enrollments, submissions, grades, certificates, discussions, progress, gamification, billing and
> calendar personal data outside the request, with **no check that proves coverage**. 009 also runs
> fulfilment **inline on the request path** (its own spec flags moving it to a durable worker as a
> follow-up). Feature 025 (audit logging) keeps an append-only, hash-chained trail that **retains
> references to subjects who are later erased** with no resolution. Feature 026 (retention) coordinates
> erasure with disposal but notes that a **legal/litigation hold is entirely absent**. This slice closes
> those three gaps: it makes coverage a registered, automatically-verified property; moves export and
> erasure to idempotent background jobs with a dead-letter path; resolves audit references to erased
> subjects; and adds a hold that blocks erasure.

## Clarifications

### Session 2026-06-20

- Q: What is the authoritative source that enumerates personal-data stores for the completeness check — self-declaration by each feature, or a central manifest? → A: A **central, version-controlled manifest of personal-data stores is authoritative**, cross-checked against the registry; a store present in the manifest but missing a registered contributor+eraser (and not an explicitly declared exemption) fails the check (central manifest catches a feature that simply forgot to self-declare — fail-closed for privacy coverage).
- Q: When an export is already in progress for a person whose erasure is then requested, what is the single defined outcome? → A: The **in-flight export is cancelled and any partial or produced copy is scrubbed as part of erasure**, before erasure is marked complete (never leave a fresh cleartext copy of an erased subject — fail-closed for privacy).
- Q: Who may place and lift a legal hold, can it auto-expire, and how long may a suspended erasure remain before escalation? → A: Only an **org-scoped compliance/legal authority** (per feature 008 authorization) may place or lift a hold; holds **never auto-expire** and must be explicitly lifted; a suspended erasure remains held indefinitely but is **escalated to the compliance operator on a configurable SLA (default 30 days)** so an indefinite hold is never silent (explicit-lift is fail-closed for legal/evidentiary duty; escalation prevents silent stalls).

## User stories (priority order; each independently testable = a viable MVP)

- **P1 (MVP):** As a person whose data is held across many parts of the platform, I want an erasure or
  export request to reach every part that holds my personal data — with nothing silently left out — so
  that exercising my rights is actually complete and not a partial gesture.
  - Acceptance (Given/When/Then):
    - **Given** my personal data is spread across many features, **When** I request an export, **Then**
      the copy I receive includes my data from every feature that holds it, each clearly attributed to
      its source, with none omitted.
    - **Given** my personal data is spread across many features, **When** I request erasure and it
      completes, **Then** my personal data is rendered permanently unrecoverable in every feature that
      held it, with none left behind.
    - **Given** a new feature that stores personal data has not declared how its data is exported and
      erased, **When** the platform's completeness check runs, **Then** the check fails and names the
      uncovered data, so the gap cannot reach production.

- **P2:** As a person exercising my rights, I want my request to be fulfilled reliably even if some part
  of the work temporarily fails, so that I am never left half-exported or half-erased.
  - Acceptance (Given/When/Then):
    - **Given** an export or erasure request, **When** it is accepted, **Then** the work runs in the
      background off my submission and I can see whether it is in progress, complete, or held — without
      my request blocking on it.
    - **Given** a transient failure while fulfilling my request, **When** the work is retried, **Then**
      it resumes safely and completes exactly once — producing no second copy of my data and never
      partially re-erasing — and a request that keeps failing is set aside for operator attention rather
      than silently lost.

- **P3:** As a compliance administrator, I want erasure to remove a person from view while the permanent
  who-did-what trail survives, and I want erasure blocked for anyone under a legal hold, so that the
  right to erasure and our legal and evidentiary duties coexist.
  - Acceptance (Given/When/Then):
    - **Given** the permanent compliance trail references a person who is later erased, **When** I review
      the trail, **Then** the entries remain and stay tamper-evident, but the person is shown as a stable
      anonymous reference rather than by their identity, and no original personal data resurfaces.
    - **Given** a person is under a legal or litigation hold, **When** an erasure for them is requested,
      **Then** it is refused or suspended rather than carried out, and the requester is told it is held.
    - **Given** a held erasure request, **When** the hold is later lifted, **Then** the erasure proceeds
      to completion without the person having to ask again.

## Functional requirements

- **FR-001:** Every feature that holds personal data MUST declare, through a single shared registry, how
  that data is collected for export and how it is rendered unrecoverable for erasure, and MUST declare
  which personal-data stores it owns — so export and erasure fan out across all owners from one place.
- **FR-002:** The system MUST provide an automated completeness check that enumerates every
  personal-data-bearing store on the platform and FAILS if any such store is not covered by both a
  registered export contributor and a registered eraser, so an uncovered feature cannot ship.
- **FR-003:** An export request MUST gather the requesting person's personal data from every registered
  contributor and assemble a single complete, machine-readable copy in which each part is attributed to
  the source that supplied it.
- **FR-004:** An erasure request MUST, when fulfilled, render the person's personal data permanently
  unrecoverable in every registered store that held it, leaving none behind.
- **FR-005:** Export and erasure MUST be fulfilled as durable background work taken off the request path,
  so accepting a request never depends on the fulfilment finishing.
- **FR-006:** Fulfilment of an export or erasure MUST be idempotent and retry-safe: re-running it after a
  partial or failed attempt completes the request exactly once, never producing a second copy of the
  data and never partially re-erasing.
- **FR-007:** A request whose fulfilment fails repeatedly MUST be diverted to a dead-letter path for
  operator attention rather than being retried forever or silently dropped, and its state MUST remain
  observable to the requester.
- **FR-008:** Erasure MUST render personal data unrecoverable by destroying the per-subject decryption
  capability and pseudonymizing or scrubbing any remaining cleartext, and MUST NEVER delete or overwrite
  any entry in the append-only compliance or audit history.
- **FR-009:** After a person is erased, every reference to that person inside the permanent compliance
  and audit history MUST resolve to a stable anonymous identifier rather than to their identity, so the
  history stays usable and tamper-evident while no original personal data resurfaces.
- **FR-010:** The system MUST let an authorized party place a legal or litigation hold on a person, and
  MUST refuse or suspend any erasure of a person under such a hold instead of carrying it out.
- **FR-011:** When a hold blocking an erasure is lifted, the system MUST complete the previously
  suspended erasure without requiring the person to submit a new request.
- **FR-012:** The completeness check, registry coverage, and the never-delete-audit guarantee MUST hold
  per organization, with no path for one organization's request to reach, export, or erase another
  organization's data.
- **FR-013:** Placing or lifting a hold, accepting a request, completing an export or erasure, diverting
  a request to the dead-letter path, and resolving audit references on erasure MUST each be recorded as a
  sensitive action in the tamper-evident history without exposing the personal data itself.
- **FR-014:** The completeness check MUST distinguish a store that is *intentionally* exempt from
  export/erasure (for example, an append-only compliance store that is preserved by design) from one that
  is merely *unregistered*, and MUST require each exemption to be explicitly declared with a reason so
  that omissions are never silent. The authoritative enumeration of personal-data stores MUST be a
  central, version-controlled manifest that the check reads and cross-references against the registry; a
  store listed in the manifest without both a registered contributor and eraser — and not covered by a
  declared exemption — MUST fail the check, so a feature that forgets to self-register is still caught.
- **FR-015:** An export already in progress for a person whose erasure is then requested MUST be resolved
  to a single defined outcome rather than leaving a stale cleartext copy alongside an erased subject: the
  in-flight export MUST be cancelled and any partial or already-produced export copy scrubbed as part of
  the erasure, and the erasure MUST NOT be marked complete until no cleartext copy of the erased subject
  remains.
- **FR-016:** A legal hold MUST have a defined authority and lifecycle: only a party holding the
  organization-scoped compliance/legal authority (per feature 008) MAY place or lift a hold; a hold MUST
  NOT expire automatically and MUST be explicitly lifted; and an erasure suspended by a hold MUST remain
  held indefinitely but MUST be escalated to the compliance operator after a configurable suspension SLA
  (default 30 days) so that no erasure is left silently stalled.

## Key entities (plain-language business concepts)

- **Personal-data registry:** the single place every personal-data-holding feature declares its export
  contributor, its eraser, and the stores it owns; the source the completeness check reads to prove full
  coverage.
- **Data contributor (for export):** a feature's declared way of collecting one person's personal data,
  attributed to that feature, into the assembled export copy.
- **Eraser:** a feature's declared way of rendering one person's personal data unrecoverable on erasure.
- **Completeness check:** the automated gate that reads the central personal-data-store manifest and
  compares it against the set of registered contributors and erasers, failing on any store that is
  uncovered, undeclared, or missing a declared exemption reason.
- **Personal-data-store manifest:** the central, version-controlled list of every personal-data store on
  the platform that the completeness check treats as authoritative when verifying coverage.
- **Export request / Erasure request:** a person's request for a copy of, or removal of, their personal
  data — each with an observable state (in progress, complete, held, or set aside for operator
  attention).
- **Crypto-shred capability:** the per-subject decryption capability whose destruction makes that
  person's encrypted data permanently unrecoverable — the erasure primitive that coexists with the
  append-only history.
- **Erased-subject reference:** the stable anonymous identifier that every retained compliance/audit
  entry resolves to once the person it referenced is erased.
- **Legal hold:** a marker on a person, placed and lifted only by an organization-scoped compliance/legal
  authority, that blocks erasure for as long as it is in place and never auto-expires; lifting it releases
  any erasure it was suspending. A suspended erasure is escalated to the compliance operator after a
  configurable SLA (default 30 days).
- **Dead-letter request:** an export or erasure whose fulfilment has failed past its retry budget and is
  parked for operator attention, still visible to the requester.

## Success criteria (measurable, user-observable, ZERO technology nouns)

- **SC-001:** An export returns the person's data from 100% of the features that hold their personal
  data, with each part attributed to its source and 0 holders omitted across all test scenarios.
- **SC-002:** An erasure renders the person's personal data unrecoverable in 100% of the features that
  held it, with 0 holders left behind across all test scenarios.
- **SC-003:** Introducing a feature that stores personal data without declaring its export and erasure
  coverage causes the completeness check to fail 100% of the time, naming the uncovered data.
- **SC-004:** Re-running a fulfilment after a partial or failed attempt completes the request exactly
  once in 100% of cases — 0 duplicate copies produced and 0 partial re-erasures.
- **SC-005:** 100% of erasures preserve every entry of the permanent compliance and audit history (0
  entries deleted) while resolving 100% of references to the erased person to an anonymous identifier
  with 0 reappearances of original personal data.
- **SC-006:** 100% of erasure requests for a person under a legal hold are refused or suspended (0
  carried out), and 100% of suspended erasures complete automatically once the hold is lifted.
- **SC-007:** Accepting an export or erasure request does not wait on its fulfilment, and a request that
  exhausts its retries is set aside for operator attention in 100% of cases rather than being lost or
  retried indefinitely.

## Assumptions

- Assumes feature 009 (consent & compliance) is delivered — provides the data-subject export/erasure
  requests, the per-feature data-provider/eraser contracts, the crypto-shred + pseudonymize erasure
  primitive, and the once-per-subject erasure semantics this slice extends. 009 fulfils inline across
  only the registered providers (consent ledger, user profile); this slice generalizes coverage and
  moves fulfilment to durable background work.
- Assumes feature 025 (audit logging) is delivered — provides the append-only, hash-chained,
  tamper-evident trail whose entries must survive erasure and whose subject references this slice
  resolves to an anonymous identifier.
- Assumes feature 026 (retention) is delivered — provides the never-purge-compliance guarantee and the
  erasure/disposal coordination; the legal hold this slice adds is the concept 026 noted as absent.
- Assumes feature 003 (jobs & events foundation) is delivered — provides the durable background queue,
  retry, and dead-letter path that fulfilment runs on.
- Assumes features 006 (tenancy) and 008 (auth & authorization) are delivered — provide the organization
  boundary every request is scoped to and the authority to place/lift holds and to act as operator on
  dead-lettered requests.
- The personal-data-holding features that must register (beyond consent and users today) include
  enrollments, submissions, grading, certificates, discussions, progress, gamification, billing, and
  calendar; the completeness check is the mechanism that enforces this rather than relying on each team
  to remember.
- The authoritative store enumeration for the check is a central, version-controlled manifest (FR-014);
  a pending export is cancelled and its copy scrubbed as part of erasure (FR-015); and legal holds are
  placed/lifted only by an org-scoped compliance/legal authority, never auto-expire, and escalate a
  suspended erasure after a configurable SLA defaulting to 30 days (FR-016) — see Clarifications.

**Implements** DSR-COMPLETE; **satisfies** Articles II, VI, VII, IX, XIV.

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
