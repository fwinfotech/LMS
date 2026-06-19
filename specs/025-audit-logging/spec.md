# Feature Specification: Audit Logging

**Feature ID:** `025-audit-logging`
**Status:** Implemented
**Inputs:** `speckit-prompts/025-audit-logging/specify.md`

> Tech-AGNOSTIC. Describe behavior and outcomes — no framework, DB, HTTP status code, or class names.
> Cross-cutting requirements are inherited from the Definition of Done below; describe only what is
> unique to this feature.

## Summary

Every sensitive action on the platform — a role or permission change, an enrollment change, a grade
change, a certificate issuance or revocation, a consent decision, an administrator sign-in or
impersonation, and any access to personal data — is written into a permanent, tamper-evident trail that
an authorized administrator can review and report on, without ever exposing the personal data behind
those actions, so the organization can prove who did what and when and trust that the record has not
been altered.

## User stories (priority order; each independently testable = a viable MVP)

- **P1 (MVP):** As a compliance administrator, I want every sensitive action recorded in a permanent
  trail that cannot be altered or deleted, so that I have a trustworthy account of who did what, to
  whom, and when.
  - Acceptance (Given/When/Then):
    - Given a sensitive action takes place (for example a role change, a grade change, or a certificate
      issuance), When it completes, Then a single trail entry is added capturing who acted, the action,
      the affected subject or record, the moment, and the originating context, and nothing previously
      recorded is changed.
    - Given any existing trail entry, When anyone attempts to edit or delete it, Then the attempt is
      refused and the entry remains exactly as written.
    - Given a sequence of recorded entries, When their integrity is checked, Then any insertion,
      removal, or modification anywhere in the sequence is detectable.

- **P2:** As a compliance administrator, I want to search and filter the trail by who, what, when, and
  which record, so that I can investigate a specific incident or produce evidence on demand.
  - Acceptance (Given/When/Then):
    - Given a populated trail, When I filter by actor, action type, affected record, or a date range,
      Then I see only the matching entries in time order, restricted to my own organization.
    - Given a filtered result, When I export it, Then I receive a machine-readable report of exactly
      those entries.

- **P3:** As a compliance administrator, I want the trail to show what happened without revealing the
  personal data itself, so that reviewing the record never becomes a new way to leak personal data.
  - Acceptance (Given/When/Then):
    - Given an entry about an action on personal data, When I view it, Then I see references and
      non-identifying descriptors but not the underlying personal data values.
    - Given I lack the authority to view the trail, When I attempt to read it, Then access is refused.

## Functional requirements

- **FR-001:** The system MUST record each sensitive action as a single trail entry capturing who acted,
  the action performed, the affected subject or record, the exact time, and the originating context
  (such as the request that caused it).
- **FR-002:** The system MUST treat the trail as permanent and append-only: no entry can ever be edited
  or removed once written, and corrections are expressed only by adding new entries.
- **FR-003:** The system MUST make the trail tamper-evident, so that any insertion, deletion, or
  modification of any entry can be detected, including reordering of the sequence.
- **FR-004:** The system MUST record a sensitive action exactly once, with no missing entries for
  in-scope actions and no duplicate entries for a single action.
- **FR-005:** The system MUST be able to capture, at minimum, these sensitive actions: role or
  permission changes, enrollment changes, grade changes, certificate issuance and revocation, consent
  decisions, administrator sign-in and impersonation, and access to personal data.
- **FR-006:** The system MUST let an authorized administrator search and filter the trail by action
  type and affected record, and view results in time order. *(Actor and date-range filtering and
  cursor pagination are inferred follow-ups; the shipped read narrows by action and resource and
  returns the most recent entries.)*
- **FR-007:** The system MUST let an authorized administrator obtain a filtered set of trail entries as
  a machine-readable report. *(Shipped as a machine-readable JSON list response; a dedicated
  asynchronous export job is an inferred follow-up — not built in this slice.)*
- **FR-008:** The system MUST present the trail so that it describes what happened using references and
  non-identifying descriptors, without exposing the personal-data values behind those actions (the
  detail payload is withheld from review responses).
- **FR-009:** The system MUST keep every trail entry scoped to a single organization, with no path for
  one organization to see another's entries.
- **FR-010:** The system MUST restrict reading, searching, and verifying the trail to people who hold
  the authority to review it, and refuse all others.
- **FR-011:** The system MUST store entries against a single absolute timeline; reviewers see
  timestamps rendered in their chosen language and timezone (rendering owned by the admin UI, 031).
- **FR-012:** The system MUST keep recording the trail reliably as part of the action being recorded,
  serializing per-organization writes so the trail stays linear without blocking unrelated work.
- **FR-013:** The set of actions treated as sensitive MUST be definable as a catalogue so new sensitive
  actions can be added consistently. *(In the shipped slice each recording feature supplies its own
  action descriptor string; a single reviewable catalogue is an inferred follow-up.)*
  [NEEDS CLARIFICATION: the authoritative launch catalogue of auditable actions and the exact
  descriptor captured for each]
- **FR-014:** The system MUST define how trail integrity is anchored over time so the whole sequence
  can be independently verified — realized as a per-organization hash chain that is re-derived on demand
  by the verification action. *(Periodic external anchoring/sealing is an inferred follow-up.)*
  [NEEDS CLARIFICATION: how often, if ever, the chain is externally anchored or sealed]
- **FR-015:** The system MUST define which parts of an entry are shown when personal data is involved —
  realized by withholding the detail payload entirely from review responses while still returning
  references and descriptors.
  [NEEDS CLARIFICATION: per-field, per-action redaction rules if finer-grained disclosure is needed]

## Key entities (plain-language business concepts)

- **Audit entry:** one permanent record of a single sensitive action — who acted, the action, the
  affected subject or record, the moment, the originating context (correlation reference), a detail
  payload, and an integrity marker (a hash plus the previous entry's hash) linking it to the rest of the
  sequence; belongs to one organization (or to a global scope when no organization applies).
- **Actor:** the person or system identity that performed the action, captured as a reference, not as
  personal data.
- **Auditable action:** a named kind of sensitive action; in the shipped slice each recording feature
  supplies the action name and descriptor.
- **Affected record reference:** a non-identifying pointer to the subject or record the action touched
  (a resource kind plus its identifier — for example an enrollment, a grade, a certificate, or a consent
  decision).
- **Integrity chain:** the ordered, per-organization linkage across entries (each entry's hash derived
  from the previous entry's hash plus the entry's canonical content) that makes the trail tamper-evident
  and independently re-derivable.
- **Audit report:** a machine-readable list of a filtered set of entries produced for review or
  evidence (returned inline in this slice).

## Success criteria (measurable, user-observable, ZERO technology nouns)

- **SC-001:** 100% of in-scope sensitive actions produce exactly one trail entry — zero missing and zero
  duplicate entries across all test scenarios.
- **SC-002:** 100% of attempts to edit or delete an existing trail entry are refused, and the entry is
  preserved unchanged.
- **SC-003:** 100% of tampering attempts (inserting, removing, reordering, or altering any entry) are
  detectable when the trail's integrity is checked.
- **SC-004:** An administrator can locate the entries for a specific incident using filters in 4 steps
  or fewer, with filtered results returned within 3 seconds for a trail of up to 1 million entries.
- **SC-005:** 0 personal-data values are exposed in trail views or reports across all test scenarios;
  only references and non-identifying descriptors appear.
- **SC-006:** 0% of unauthorized attempts to read, search, or verify the trail succeed.
- **SC-007:** Recording a sensitive action adds no more than 50 milliseconds to the action it
  accompanies at the 95th percentile, and never blocks or fails the underlying action.

## Assumptions

- Assumes feature 002 (database-foundation) is delivered — provides the append-only trigger on the
  audit table that prevents any later edit or deletion of trail entries.
- Assumes feature 001 (api-platform) is delivered — provides the platform-wide audit-record contract
  (port) and originating-context (correlation) information attached to each request.
- Assumes feature 006 (tenancy-organizations) is delivered — provides organization context so every
  trail entry is isolated to exactly one organization.
- Assumes feature 008 (auth-identity-authorization) is delivered — provides authenticated identity,
  roles, and resource-scoped authorization so the actor is known and only authorized reviewers read the
  trail.
- This feature is built early so later features (role/enrollment/grade/certificate/consent changes and
  administrator access) record into an established trail rather than each inventing its own; those
  features supply the action descriptors but the trail is owned here.
- Each sensitive action is recorded from a single source (the platform audit-record port) so it is
  never double-recorded by two different mechanisms.
- Default reviewer authority is the organization administrator (member-management capability).
  [NEEDS CLARIFICATION: an explicit cross-organization super-admin review allowance]

**Implements** AUD; **satisfies** Articles II, IX, XIII (also IV tenant isolation, V resource-scoped
read authz, VI no personal-data values, X typed errors + `/v1`, XII clean/hexagonal).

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
