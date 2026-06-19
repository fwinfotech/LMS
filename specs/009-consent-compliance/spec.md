# Feature Specification: Consent & Compliance

**Feature ID:** `009-consent-compliance`
**Status:** Implemented
**Inputs:** `speckit-prompts/009-consent-compliance/specify.md`

> Tech-AGNOSTIC. Describe behavior and outcomes — no framework, DB, HTTP status code, or class names.
> Cross-cutting requirements are inherited from the Definition of Done below; describe only what is
> unique to this feature.

## Summary

Record every person's privacy choices in a permanent, never-overwritten consent history; block
protected personal-data activities whenever the required permission is missing; and let each person
exercise their data-subject rights (get a copy of their data, ask to have it erased) — so the platform
honors each individual's choices and stays compliant with data-protection law.

## User stories (priority order; each independently testable = a viable MVP)

- **P1 (MVP):** As a person whose data is processed, I want to give or withhold consent for a specific
  purpose and have that choice recorded permanently, so that there is a trustworthy record of what I
  agreed to and when.
  - Acceptance (Given/When/Then):
    - Given a consent request for a named purpose, When I grant it, Then a new consent record is added
      showing the purpose, the legal basis, the moment I agreed, the wording version I saw, and the
      evidence of my action, and nothing previously recorded is changed.
    - Given I previously granted consent for a purpose, When I withdraw it, Then a new withdrawal record
      is added (the earlier grant remains visible in history) and the purpose is treated as
      not-consented from that moment.
    - Given I view my consent history, When I open it, Then I see every grant and withdrawal in time
      order with their purposes and bases.

- **P2:** As a person interacting with the platform, I want any activity that needs my consent to be
  refused while that consent is absent, so that my data is only used the way I agreed.
  - Acceptance (Given/When/Then):
    - Given a consent-gated activity for a purpose I have not consented to (or have withdrawn), When I
      or the platform attempts it, Then it is refused with a clear, machine-readable reason naming the
      missing consent, and no protected data is processed.
    - Given I hold valid consent for that purpose, When the same activity runs, Then it proceeds
      normally.

- **P3:** As a person whose data is held, I want to request a copy of all my personal data and request
  erasure, so that I can exercise my data-subject rights.
  - Acceptance (Given/When/Then):
    - Given I request an export, When the request is fulfilled, Then I receive a complete,
      machine-readable copy of my personal data within the stated time window.
    - Given I request erasure, When it is processed, Then my personal data becomes permanently
      unrecoverable while the tamper-evident compliance history of who-did-what is preserved, and I am
      told the request is complete.

## Functional requirements

- **FR-001:** The system MUST record each consent decision as a new entry capturing the data subject,
  the purpose, the legal basis, the exact time, the version of the consent wording shown, and evidence
  of the action.
- **FR-002:** The system MUST treat the consent history as permanent and append-only: existing entries
  can never be edited or removed, and a change of mind is expressed only by adding a new grant or
  withdrawal entry.
- **FR-003:** The system MUST let a person grant and withdraw consent for each distinct purpose
  independently.
- **FR-004:** The system MUST determine current consent for a purpose from the most recent entry for
  that subject and purpose.
- **FR-005:** The system MUST refuse any consent-gated activity when the required consent for its
  purpose is absent, withdrawn, or expired, returning a clear reason that names the missing consent,
  and MUST NOT process protected personal data in that case.
- **FR-006:** The system MUST allow a consent-gated activity to proceed when valid consent for its
  purpose is present.
- **FR-007:** The system MUST let a person request and receive a complete, machine-readable copy of
  their personal data held across the platform.
- **FR-008:** The system MUST let a person request erasure of their personal data and, when fulfilled,
  render that data permanently unrecoverable while preserving the tamper-evident compliance and audit
  history.
- **FR-009:** The system MUST keep every consent record, export request, and erasure request scoped to
  a single organization with no cross-organization visibility.
- **FR-010:** The system MUST record consent decisions, export requests, and erasure requests as
  sensitive actions in the tamper-evident audit history without exposing the personal data itself.
- **FR-011:** The system MUST reject any externally supplied consent, export, or erasure instruction
  that is malformed or fails verification, before it affects any stored data. (Implemented:
  consent-evidence is sanitized — identifying fields one-way-hashed and the blob bounded — before it is
  written to the immutable ledger.)
- **FR-012:** The system MUST present consent requests, history, and outcomes in the person's chosen
  language with timestamps shown in their timezone. (Consent UI deferred to features 030/031; the API
  returns ISO-8601 timestamps and stable purpose keys for client-side localization.) (inferred)
- **FR-013:** The catalogue of consent-gated activities MUST be configurable so new protected flows can
  be added without re-deriving past consent. (Implemented: a per-tenant purpose catalogue, idempotently
  auto-seeded from the launch set.)
- **FR-014:** The system MUST treat consent as expired after a defined validity period where law or
  policy requires re-consent. (Implemented: per-purpose `validityDays`; an expired latest grant derives
  as not-consented.)

### Decisions locked at build time (resolving the source [NEEDS CLARIFICATION] markers)

- Launch consent-gated purposes: `marketing`, `analytics`, `third_party_sharing`, and `contact_details`
  (added by feature 010 to gate phone numbers). `account_essentials` is contract-basis and not gated.
- Validity defaults: opt-in purposes expire after 365 days; `account_essentials` and `contact_details`
  do not expire (`validityDays = null`).
- Erasure technique: crypto-shred the per-subject encryption key plus pseudonymize cleartext PII and
  scrub completed export artifacts — chosen so the right-to-erasure coexists with the append-only
  consent and audit history.
- Legal bases: `consent`, `contract`, `legal_obligation`, `legitimate_interest`, `vital_interest`,
  `public_task`.

## Key entities (plain-language business concepts)

- **Consent record:** one permanent entry of a single consent decision — links a data subject to a
  purpose, with legal basis, decision (granted/withdrawn), timestamp, wording version, and (sanitized)
  evidence; belongs to one organization; never edited or deleted.
- **Consent purpose:** a named reason data may be used (account essentials, marketing, analytics,
  third-party sharing, contact details), each with its current consent wording, version, default legal
  basis, validity period, and whether it gates protected flows.
- **Data subject:** the individual whose personal data and consent choices are tracked.
- **Consent gate:** the rule binding a protected activity to the purpose whose consent it requires;
  reusable by other features to refuse a flow when consent is missing.
- **Data export request:** a person's request for a copy of their data, with status and the produced
  copy.
- **Erasure request:** a person's request to remove their data, with status and the record that erasure
  completed while compliance history was preserved (once-per-subject).
- **Crypto-shred key:** a per-subject encryption key whose destruction renders the subject's data
  permanently unrecoverable. (inferred — implementation primitive, not named in the source prompt)

## Success criteria (measurable, user-observable, ZERO technology nouns)

- **SC-001:** 100% of consent records, once written, are never altered or deleted — attempts to change
  history are rejected in 100% of cases.
- **SC-002:** 100% of consent-gated activities are refused while the required consent is absent or
  withdrawn, with zero protected-data leaks in test scenarios.
- **SC-003:** A person can record a consent decision in 3 steps or fewer, and the decision is reflected
  in their history within 2 seconds.
- **SC-004:** A data-export request returns a complete copy of the person's data within 24 hours, with
  at least 99% of requests fulfilled in that window.
- **SC-005:** An erasure request renders the subject's personal data unrecoverable within 7 days while
  preserving 100% of the compliance/audit history entries.
- **SC-006:** 100% of withdrawals take effect immediately, so the next attempt at a gated activity for
  that purpose is refused with no delay.

## Assumptions

- Assumes feature 008 (auth-identity-authorization) is delivered — authenticated identity, organization
  context, roles, and resource-scoped authorization so requests can be tied to a known person and org.
- Assumes feature 002 (database-foundation) is delivered — the permanent append-only storage guarantee
  (DB trigger) for consent and audit history.
- Assumes feature 003 (jobs-events-foundation) is delivered — reliable background processing so export
  and erasure can be fulfilled off the request path. (Note: in the current build, export and erasure
  fulfilment runs **inline in the API** single-process; moving it to a worker outbox-subscriber is a
  documented follow-up.)
- Erasure is achieved by making personal data permanently unreadable (crypto-shred key destruction +
  pseudonymization) rather than by deleting compliance/audit history, so the append-only history and the
  right to erasure coexist.
- Field-level PII encryption under the crypto-shred key is deferred; the active erasure primitive today
  is key-destruction plus tombstone/pseudonymize of cleartext PII and scrub of export artifacts.

**Implements** CNS; **satisfies** Articles VI, XVIII (and the Article-II append-only invariant for
consent records).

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
