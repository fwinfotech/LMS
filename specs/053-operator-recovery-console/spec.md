# Feature Specification: Operator Recovery Console

**Feature ID:** `053-operator-recovery-console`
**Status:** Draft
**Inputs:** `speckit-prompts/053-operator-recovery-console/specify.md`

> Tech-AGNOSTIC. Describe behavior and outcomes — no framework, DB, HTTP status code, or class names.
> Cross-cutting requirements are inherited from the Definition of Done below; describe only what is
> unique to this feature.

## Summary

Give operators a single console to recover the platform's parked work: inspect and
replay dead-lettered events and jobs, re-send webhook deliveries that gave up,
retry export/erasure requests that were set aside, and place or release a legal hold
— so that nothing the async and compliance machinery durably parked stays stuck
forever, and every recovery action is deliberate, attributed, and recorded.

> **Context (why this slice exists):** The async backbone (003) parks an event in a
> dead-letter holding once it exhausts its retries, keeping the last error and never
> auto-purging it — but ships **no replay or requeue tooling**, so a parked event has
> nowhere to go. Webhooks (028) durably park an undeliverable outbound delivery after
> the final attempt, and 028 **explicitly defers re-send of a parked delivery** as a
> follow-up. Export/erasure completeness (037) diverts a request that fails past its
> retry budget to a dead-letter path "for operator attention" (FR-007) and adds a
> legal hold that blocks erasure (FR-010) — the hold concept retention (026) noted as
> **absent** — yet provides **no operator surface** to give that attention or to manage
> the hold. The admin console (031) presents integrations and their delivery activity
> read-only, with no recovery actions. This slice closes those gaps with one operator
> recovery console, surfaced inside the existing admin experience.

## Clarifications

### Session 2026-06-20

- Q: When an operator replays a parked entry whose originating record no longer exists, is it refused, skipped, or discarded-and-removed? → A: **Refused with a clear machine-readable reason, then marked unresolvable so it leaves the active replay queue but is retained (never silently discarded)** — fail-closed: parked work is never dropped without an attributed operator decision, and the audited record stays inspectable.
- Q: Is the recovery console open to any organization admin or restricted to a narrower operator role? → A: **Restricted to a dedicated platform-operator authority distinct from ordinary org admin** — recovery touches DLQ replay, data-subject erasure, and legal holds (security, privacy, minors), so it is gated to a narrower, explicitly granted role and denied to everyone else (fail-closed; Article V).
- Q: Are parked items ever auto-aged-out, or retained until an operator resolves them? → A: **Retained until explicitly resolved (reprocessed, re-sent, retried to completion, dismissed, or marked unresolvable); never auto-purged or silently aged away** — consistent with feature 003's never-auto-purge holding and SC-001.
- Q: What is the maximum entries per bulk action and is re-driving rate-limited per destination? → A: **Configurable safety ceiling defaulting to 100 entries per single bulk replay or re-send, with re-send paced per destination at a configurable default of 5 deliveries/second** — sensible defaults, operator-tunable, protect downstream processing and partner endpoints.

## User stories (priority order; each independently testable = a viable MVP)

- **P1 (MVP):** As a platform operator, I want to see every piece of background work
  that was parked after exhausting its retries — with its last error and how long it
  has been stuck — and put it back into processing, so that a transient failure no
  longer strands an event forever.
  - Acceptance (Given/When/Then):
    - **Given** an event or background job that has been diverted to the dead-letter
      holding, **When** I open the recovery console, **Then** I see it listed with its
      type, originating reference, attempt count, last error, and how long it has been
      parked — scoped to my organization.
    - **Given** a parked entry, **When** I replay it, **Then** it is put back into
      normal processing and, on success, leaves the parked list; replaying the same
      entry again (or one already reprocessed) does not cause its effect to happen a
      second time.
    - **Given** I select several parked entries, **When** I replay them together,
      **Then** each is requeued, up to a defined safety ceiling per action, and the
      outcome of each is reported back to me.

- **P2:** As a platform operator, I want to re-send webhook deliveries that were parked
  after all delivery attempts failed, so that a partner that was temporarily
  unreachable still receives the events it missed.
  - Acceptance (Given/When/Then):
    - **Given** a destination with parked (dead-lettered) deliveries, **When** I view
      its delivery activity, **Then** I see each parked delivery with its event,
      attempt count, and last error.
    - **Given** a parked delivery, **When** I re-send it, **Then** it is delivered
      again carrying its original signed payload and event reference, so the partner
      can still recognize and discard it if it had in fact arrived.
    - **Given** I trigger a re-send of many parked deliveries, **When** the action
      runs, **Then** each is re-driven without overwhelming the destination, and a
      delivery that succeeds leaves the parked list.

- **P3:** As a compliance operator, I want to manage data-subject export and erasure
  requests that were set aside, and to place or release a legal hold, so that people's
  rights are completed reliably and our legal duties are honored.
  - Acceptance (Given/When/Then):
    - **Given** an export or erasure request, **When** I open its recovery view,
      **Then** I see its state — in progress, complete, held, or set aside for
      operator attention — for my organization only.
    - **Given** an export or erasure request that was set aside after repeated
      failure, **When** I retry it, **Then** it resumes safely and completes exactly
      once — producing no second copy and never partially re-erasing.
    - **Given** a person, **When** I place a legal hold on them, **Then** any erasure
      for them is refused or suspended rather than carried out; **When** I later
      release the hold, **Then** any suspended erasure proceeds to completion without
      the person re-requesting.

## Functional requirements

- **FR-001:** The system MUST present operators a list of every event or job that has
  been diverted to the dead-letter holding, showing for each its type, originating
  reference, attempt count, last recorded error, and how long it has been parked,
  scoped to the operator's organization.
- **FR-002:** The system MUST let an operator replay (requeue) a single parked entry
  so it re-enters normal processing, and MUST remove it from the parked list once it
  is reprocessed successfully.
- **FR-003:** Replaying a parked entry MUST be idempotent: a requeued event or job
  MUST be acted on effectively once, so that replay — including accidental double
  replay, or replay of an entry that was in fact already processed — never duplicates
  the underlying effect.
- **FR-004:** The system MUST let an operator replay a selected set of parked entries
  in one action, up to a defined safety ceiling, and MUST report the per-entry
  outcome (requeued, refused, or failed) rather than silently succeeding or failing as
  a batch.
- **FR-005:** The system MUST present, per outbound webhook destination, the deliveries
  that were parked after exhausting their delivery attempts, each with its event
  reference, attempt count, and last error.
- **FR-006:** The system MUST let an operator re-send one or many parked webhook
  deliveries, each carrying its original signed payload and stable event reference so
  the receiving partner can detect and discard a duplicate, and MUST remove a delivery
  from the parked list once it is delivered successfully.
- **FR-007:** Re-sending parked deliveries MUST be paced so that re-driving many at
  once does not overwhelm a destination, and MUST never alter the content or origin
  proof of the original delivery.
- **FR-008:** The system MUST present each data-subject export and erasure request with
  its current state — in progress, complete, held, or set aside for operator attention
  — scoped to the operator's organization.
- **FR-009:** The system MUST let an operator retry an export or erasure request that
  was set aside after repeated failure, and that retry MUST resume safely and complete
  the request exactly once — never producing a second copy of the data and never
  partially re-erasing.
- **FR-010:** The system MUST let an authorized operator place a legal hold on a person,
  after which any erasure of that person MUST be refused or suspended rather than
  carried out; and MUST let an authorized operator release a hold, after which any
  erasure it was suspending proceeds to completion without the person re-requesting.
- **FR-011:** Every recovery action — replaying a parked entry, re-sending a parked
  delivery, retrying an export or erasure request, and placing or releasing a legal
  hold — MUST be recorded as a sensitive action in the tamper-evident history,
  attributed to the acting operator, without exposing personal data or secret values.
- **FR-012:** Every recovery view and action MUST be confined to the operator's own
  organization, with no path to inspect, replay, re-send, retry, or hold another
  organization's parked work, deliveries, requests, or people.
- **FR-013:** The system MUST refuse a recovery action it cannot safely perform —
  including replaying an entry whose originating record no longer exists — with a
  clear, machine-readable reason rather than failing silently or corrupting state.
  Such an entry MUST be marked unresolvable so it leaves the active replay queue, but
  MUST be retained (never silently discarded) with its captured reason so the refusal
  remains inspectable and audited.
- **FR-014:** The recovery console MUST be reachable only by holders of a dedicated
  platform-operator authority — distinct from and narrower than ordinary organization
  admin — and the actions within it MUST be permitted only to that authority; everyone
  else, including org admins without the operator grant, is refused and shown no
  recovery data. Because recovery touches dead-letter replay, data-subject erasure, and
  legal holds, access fails closed by default and is granted explicitly.
- **FR-015:** Parked entries, parked deliveries, and set-aside requests MUST remain
  available to operators until they are explicitly resolved (successfully reprocessed,
  re-sent, retried to completion, explicitly dismissed, or marked unresolvable). No
  parked item is ever auto-aged-out or silently purged; retention is bounded only by an
  operator's resolving action, consistent with the underlying dead-letter holding that
  never auto-purges.
- **FR-016:** The system MUST apply a configurable safety ceiling — defaulting to 100
  entries — to any single bulk replay or bulk re-send action, and MUST pace re-driving
  of parked webhook deliveries per destination at a configurable default of 5
  deliveries per second, so that no recovery action floods downstream processing or a
  partner destination. The ceiling and pacing MUST be operator-tunable but never absent.

## Key entities (plain-language business concepts)

- **Parked entry (dead-letter):** an event or background job that exhausted its retries
  and was diverted to the dead-letter holding rather than dropped; carries its type,
  originating reference, attempt count, last error, and parked-since time; belongs to
  one organization; awaits operator replay.
- **Replay action:** an operator's request to put a parked entry back into normal
  processing; idempotent at the effect level, recorded as a sensitive action.
- **Parked delivery (dead-lettered webhook):** an outbound webhook delivery that failed
  all its attempts and was set aside, retaining its event reference, signed payload,
  attempt count, and last error; belongs to one destination within one organization.
- **Re-send action:** an operator's request to deliver a parked delivery again using
  its original signed payload and event reference; paced and recorded.
- **Recoverable request:** a data-subject export or erasure request with an observable
  state (in progress, complete, held, set aside for operator attention) that an
  operator can retry when it was set aside.
- **Legal hold:** a marker placed on a person that blocks their erasure for as long as
  it is in place; releasing it lets any suspended erasure proceed.
- **Recovery record:** the tamper-evident, attributed entry written for each replay,
  re-send, retry, hold placement, or hold release.

## Success criteria (measurable, user-observable, ZERO technology nouns)

- **SC-001:** 100% of work parked after exhausting its retries is visible to an
  authorized operator with its last error and parked-since time, and 0 parked items
  are hidden or silently aged away without an operator's action.
- **SC-002:** An operator can return a parked entry to processing in 3 steps or fewer,
  and replaying the same entry more than once causes the underlying effect to happen at
  most once in 100% of cases.
- **SC-003:** A parked webhook delivery, when re-sent, reaches the destination carrying
  the same content and origin proof as the original, so the partner can recognize a
  duplicate; 0 re-sends alter the original payload.
- **SC-004:** Retrying a set-aside export or erasure request completes it exactly once
  in 100% of cases — 0 duplicate copies produced and 0 partial re-erasures.
- **SC-005:** 100% of erasures for a person under a legal hold are refused or suspended
  (0 carried out), and 100% of suspended erasures complete automatically once the hold
  is released, with no re-request.
- **SC-006:** 100% of replay, re-send, retry, hold, and release actions are recorded as
  attributed sensitive entries in the tamper-evident history, with 0 instances of
  personal data or secret values exposed in those records.
- **SC-007:** 0 recovery views or actions reach another organization's parked work,
  deliveries, requests, or people across the full test suite.
- **SC-008:** A single bulk replay or re-send never exceeds the defined safety ceiling,
  and 100% of bulk actions report a per-item outcome rather than an opaque pass/fail.

## Assumptions

- Assumes feature 003 (jobs & events foundation) is delivered — provides the durable
  dead-letter holding that retains the last error and never auto-purges, and the
  normal-processing path a replay requeues into; this slice adds the missing replay /
  requeue tooling.
- Assumes feature 028 (integrations & webhooks) is delivered — provides the durable
  parked-delivery records with retained payload, signature, and last error; this slice
  delivers the re-send that 028 deferred.
- Assumes features 026 (data lifecycle & retention) and 037 (DPDP erasure & export
  completeness) are delivered — provide the export/erasure requests run as durable
  background work with a dead-letter path and observable state, and the legal-hold
  concept that blocks erasure; this slice gives operators the surface to retry set-aside
  requests and to place / release holds.
- Assumes feature 031 (admin experience) is delivered — provides the role-gated,
  organization-scoped admin console shell, navigation, and read-only delivery/health
  views this console's recovery areas extend with actions.
- Assumes feature 025 (audit logging) is delivered — provides the tamper-evident,
  append-only history every recovery action is recorded into.
- Assumes features 006 (tenancy) and 008 (auth & authorization) are delivered — provide
  the organization boundary every recovery view is scoped to and the authority that
  gates who may operate recovery and place / release holds.
- This console adds operator *actions* over machinery and requests that already exist;
  it introduces no new domain other than the recovery actions themselves and their
  audit. Previously open questions are now resolved (see Clarifications): the operator
  authority is a dedicated platform-operator role distinct from org admin (FR-014); bulk
  actions carry a configurable ceiling of 100 with per-destination pacing of 5/s
  (FR-016); a missing-origin replay is refused, marked unresolvable, and retained
  (FR-013); and parked items are never auto-aged-out (FR-015).

**Implements** OPS-RECOVERY; **satisfies** Articles V, VII, IX, XIII, XIV.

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
