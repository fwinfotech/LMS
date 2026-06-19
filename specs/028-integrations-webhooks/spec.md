# Feature Specification: Integrations & Webhooks

**Feature ID:** `028-integrations-webhooks`
**Status:** Implemented
**Inputs:** `speckit-prompts/028-integrations-webhooks/specify.md`

> Tech-AGNOSTIC. Describe behavior and outcomes — no framework, DB, HTTP status code, or class names.
> Cross-cutting requirements are inherited from the Definition of Done below; describe only what is
> unique to this feature.

## Summary

Let an organization connect securely with external systems: register destinations that receive its
events, accept proven-authentic messages from approved partners, manage scoped access credentials, and
verify a learner's official credentials against a national digital service — without manual integration
work and without ever losing, duplicating, or replaying a message.

## User stories (priority order; each independently testable = a viable MVP)

- **P1 (MVP):** As an organization admin, I want to register a destination that should be told when
  something happens in our organization (e.g. a learner enrolls, a grade is finalized, a certificate is
  issued), so that our partner systems stay in sync automatically.
  - Acceptance (Given/When/Then):
    - Given I registered a destination for an event, When that event occurs, Then the destination
      receives a single notification describing the event within a short, bounded time, signed so the
      partner can prove it came from us.
    - Given a destination is temporarily unreachable, When a notification cannot be delivered, Then the
      system retries on a spaced-out schedule and, only after exhausting all attempts, parks the message
      for inspection rather than dropping it silently.
    - Given the same event occurs once, When delivery is retried after a timeout, Then the partner can
      recognize and discard the duplicate so the event is effectively acted on only once.
- **P2:** As an organization admin, I want to issue, scope, view, and revoke access credentials for our
  integrations, so that each partner has exactly the permissions it needs and a leaked credential can be
  shut off immediately.
  - Acceptance (Given/When/Then):
    - Given a credential limited to a defined set of actions, When it is used outside that set, Then the
      action is refused.
    - Given I revoke a credential, When it is next used, Then access is denied immediately.
- **P3:** As an organization admin, I want incoming messages from approved external systems to be
  accepted only when proven authentic, not stale, and not a duplicate, so no forged or replayed message
  can change our data.
  - Acceptance (Given/When/Then):
    - Given an incoming message whose authenticity proof does not match, When it arrives, Then it is
      rejected and no data changes.
    - Given a genuine message older than the freshness window or repeating one already processed, When it
      arrives, Then it is acknowledged but not acted on a second time.
- **P3:** As a learner, I want an official credential (e.g. an identity or qualification document)
  verified against the relevant national digital service, so that my record is trusted by my org.
  - Acceptance (Given/When/Then):
    - Given I request verification, When the national service confirms it, Then my record is marked
      verified with the date and source; When it cannot confirm, Then my record is left unverified with a
      clear reason and I can retry.

## Functional requirements

- **FR-001:** The system MUST let an authorized organization admin register, list, and remove
  destinations that should be notified of selected organization events, choosing which event types each
  destination receives.
- **FR-002:** The system MUST notify each registered destination when one of its subscribed events
  occurs, with enough detail to act, without delaying the action that produced the event.
- **FR-003:** Each outgoing notification MUST carry a verifiable proof of origin so the receiving partner
  can confirm it genuinely came from the platform and was not altered in transit.
- **FR-004:** When a destination cannot be reached or rejects a notification, the system MUST retry on a
  bounded, spaced-out schedule, and after the final attempt MUST set the message aside (parked) rather
  than discarding it.
- **FR-005:** Each outgoing notification MUST carry a stable event-type and occurrence reference so a
  partner can detect and ignore duplicates.
- **FR-006:** The system MUST accept messages from approved external systems only when their authenticity
  proof is valid; messages failing the check MUST be refused and no data may change.
- **FR-007:** The system MUST reject an incoming message older than a configured freshness window, and
  MUST act on an incoming message at most once even if it arrives multiple times.
- **FR-008:** The system MUST let an authorized admin create access credentials limited to a defined set
  of permitted actions (scopes), and MUST refuse any use of a revoked credential.
- **FR-009:** The system MUST let an authorized admin view, label, and revoke access credentials, and a
  revoked credential MUST be denied on its very next use.
- **FR-010:** The system MUST never display a previously issued credential's secret value again after
  creation, showing only a non-secret reference (prefix) for later identification.
- **FR-011:** The system MUST let a person request verification of an official credential against the
  relevant national digital service and MUST record the outcome (confirmed or not, with reason). *(The
  shipped verifier is a port with a stub adapter returning "not confirmed — no verifier configured";
  real DigiLocker/CRS adapters are a documented follow-up.) (inferred)*
- **FR-012:** All personal data exchanged for credential verification MUST be handled only when consent
  is present, and the request MUST carry only the minimum information needed.
- **FR-013:** The system MUST record sensitive integration actions (credential creation/revocation,
  rejected/replayed inbound messages, verification outcomes) without exposing secret values or
  unnecessary personal data. *(inferred: append-only audit via the 025 contract)*
- **FR-014:** The system MUST give an authorized admin a view of delivery attempts and their success or
  failure, including parked (dead-lettered) messages. *(Re-send of a parked delivery is a documented
  follow-up; the durable record is present.) (inferred)*
- **FR-015:** The system MUST keep all integration configuration, credentials, destinations, and delivery
  records isolated to a single organization, with no cross-organization access.
- **FR-016:** The system MUST apply fair-use limits to incoming integration traffic and outgoing
  delivery so one organization or partner cannot degrade service for others. *(inferred: the global
  rate-limit guard applies to the public inbound endpoint; per-key ceilings remain a clarification.)*

## Key entities (plain-language business concepts)

- **Outbound Destination (Webhook Endpoint):** a partner URL an org registers to receive event
  notifications; has a target address, a shared signing secret (returned once), a chosen set of
  subscribed event types, an active/paused state; belongs to exactly one organization.
- **Delivery Attempt (Webhook Delivery):** one durable record of sending a notification to a destination;
  records the event, signed payload, status (pending/delivered/failed/dead), attempt count, next-attempt
  time, last error, and whether parked (dead-lettered).
- **Inbound Message (Inbound Webhook Event):** a message received from an approved external system;
  carries an authenticity proof and a freshness marker, with a unique source+external-id reference used
  to ensure at-most-once handling.
- **Access Credential (API Key):** a scoped key an org issues to a partner; has a label, a permitted set
  of actions (scopes), an active/revoked state, a non-secret prefix reference, last-used time, and a
  creation/revocation history; belongs to exactly one organization. Only a hash is stored.
- **Verification Request:** a request to confirm an official credential against a national digital
  service; carries the subject, document kind, reference, and the confirmed/not-confirmed outcome.
- **External Service:** a third-party or national system the platform talks to (DigiLocker / CRS),
  reached behind a port that hides the specific government API.

## Success criteria (measurable, user-observable, ZERO technology nouns)

- **SC-001:** 99% of event notifications are delivered to a healthy destination within 30 seconds of the
  event occurring.
- **SC-002:** A notification that fails on first attempt is retried up to 5 times over a spread of at
  least 6 hours before being parked, and 100% of finally-failed notifications are retained (zero silent
  loss).
- **SC-003:** An admin can register a new destination and confirm a successful delivery in 3 steps or
  fewer.
- **SC-004:** 100% of incoming messages with an invalid authenticity proof, or older than the freshness
  window, or already processed, cause zero data changes.
- **SC-005:** A revoked credential is denied on 100% of subsequent uses, taking effect immediately.
- **SC-006:** A credential carries an explicit, inspectable scope set so a use outside it can be refused.
- **SC-007:** A credential's secret value is shown exactly once (at creation) and never retrievable
  thereafter.
- **SC-008:** Every credential-verification request returns a clear confirmed/not-confirmed outcome with
  a reason.
- **SC-009:** No integration record, credential, destination, or delivery log is ever accessible to
  another organization (0 cross-organization reads in testing).

## Assumptions

- Assumes feature 001 (platform foundation) is delivered (typed error model, idempotency, fair-use
  limiting, validation at the boundary).
- Assumes feature 003 (jobs & events foundation) is delivered (background-work backbone; the durable
  delivery queue + retry/backoff/DLQ here build on it).
- Assumes feature 006 (tenancy) is delivered (org scoping) and feature 009 (consent) is delivered
  (consent gate before any PII verification).
- Default: outgoing notifications are sent for recorded events (enrollment, grade finalization,
  certificate issuance); the launch event-type list is confirmed during clarification.
- Default: credential secrets are presented only at creation; the freshness window is ±300s and the proof
  scheme is HMAC-SHA256 over `<timestamp>.<body>`. *(inferred from implementation)*

**Implements** INTG; **satisfies** Articles XVIII, VII, X (and IV, V, II/IX).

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
