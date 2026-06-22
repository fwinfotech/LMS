# VideoMeet Constitution

> A secure, niche-specific video meeting platform for regulated and professional
> workflows (tele-law, tele-therapy, education/seminars, fitness/coaching), with
> built-in compliance, attendance, recording, and collaboration tools.

Every specification, plan, task list, and implementation in this repository MUST
comply with the articles below. Deviations require a recorded exception (see
**Compliance & Exceptions**).

---

## Product Principles

### Article I — Security by Default

Waiting rooms, room locks, role-based permissions, and audit logging MUST be
standard on every meeting. Insecure configurations MUST require a deliberate,
logged opt-out — never a silent default.

> *Rationale: our customers are regulated professionals; one wrongly admitted
> participant or unlogged action destroys trust permanently.*

### Article II — Niche-Aware UX

The interface, labels, defaults, and workflow prompts MUST adapt to the active
vertical (legal / therapy / education / fitness-coaching). Core workflows MUST
NOT ship as generic-only screens.

> *Rationale: niche awareness is the product's primary differentiator over
> generic meeting apps.*

### Article III — Low-Friction Joining

Participants and clients MUST be able to join from a link with no mandatory
account and no heavy setup. Added friction is justified only by safety or
compliance requirements (e.g., consent, identity confirmation).

> *Rationale: the participant is often a one-time visitor; every extra step
> loses sessions for our customers.*

### Article IV — Compliance Posture First

Consent, retention, audit, and data controls are first-class features, designed
in from day one — never add-ons. India's **DPDP Act** is the baseline regime:
data residency in-region (AWS Mumbai), data minimization, purpose limitation,
recorded lawful basis, and data-principal rights (access, correction, erasure,
withdrawal). Additional regimes (HIPAA, GDPR) MUST overlay additively without
rework.

> *Rationale: regulated workflows are the target market; compliance is the
> product, not a checkbox.*

### Article V — Workflow Over Feature Bloat

Every feature MUST measurably help a specialist (a) deliver a session, (b)
manage attendees, or (c) prove compliance. A feature that does none of those
does not ship.

> *Rationale: focus is the moat for a small vertical SaaS.*

---

## Governance & Access

### Article VI — Least Privilege & Separation of Duties

Access MUST be role-based and minimal. Distinct duties — running sessions,
managing users, managing money, auditing — map to distinct roles (Owner, Admin,
Host/Practitioner, Assistant, Participant/Client, Read-only Auditor). Auditors
are strictly read-only with no exceptions. When a permission or policy is
ambiguous, the system MUST deny and log (default-deny).

> *Rationale: a therapist, a receptionist, and an accountant must never share
> privileges.*

### Article VII — Multi-Tenant Isolation

Organization data MUST be isolated by construction. No feature, query, or API
may permit cross-tenant read or write. Tenant scoping MUST be enforced at the
data-access layer, not left to individual handlers.

> *Rationale: a single cross-tenant leak is an extinction-level event for a
> compliance-first product.*

---

## Data, Privacy & Evidence

### Article VIII — Privacy & Consent Are First-Class

All processing MUST record a lawful basis. Consent MUST be explicit, versioned,
and timestamped, and MUST be re-collected when the governing policy version
changes. Consent records are append-only.

### Article IX — Data Minimization & Retention by Policy

Collect only what a workflow needs. Every data class (chat, files, recordings,
attendance, logs) MUST have an organization-configurable retention policy and a
defined deletion path. Defaults favor the shortest defensible retention. Legal
hold overrides deletion and is itself audited.

### Article X — Server-Authoritative Scheduling

All time-based firing (reminders, retention deletion, expirations, follow-ups,
trial transitions, breakout timers) MUST be decided and executed server-side,
idempotently (idempotency keys), bucketed by due-time, and health-monitored.
A missed tick is a P0 incident. Clients never own scheduling truth.

### Article XI — Contract-First API

The API has a single machine-readable contract (OpenAPI 3.1 generated from the
implementation) that is the source of truth. Consumers MUST be generated from
it and MUST NOT hand-write request/response types. The contract is versioned
and backward-compatible within a major version.

### Article XII — Idempotency & Safe Retries

Every state-changing operation MUST be safe to retry, protected by idempotency
keys where invoked by machines (webhooks, schedulers, payment events). Invalid
state transitions MUST be rejected explicitly (HTTP 409 semantics), never
silently coerced.

### Article XIII — Observability

Every request/operation MUST carry a correlation ID that flows across logs,
traces, and error reports. Operational logs are structured JSON. `console.log`
is prohibited.

### Article XIV — Tamper-Evident Audit Log

Security- and compliance-relevant events MUST be written to an append-only,
hash-chained audit log that is independent from operational logs, cannot be
edited or deleted in-band (database-enforced), and is exportable as evidence.
Consent records share the same append-only enforcement. Each entry records
actor, action, target, timestamp, before/after where applicable, and the
correlation ID.

---

## Engineering Quality

### Article XV — Tests Are Mandatory

No feature is "done" without automated tests covering its acceptance criteria.
Critical paths — auth, admission, recording, consent, audit, billing — require
the highest coverage, including negative cases (denied access, invalid
transitions, tamper attempts).

### Article XVI — Reproducible Migrations & Builds

Schema changes flow exclusively through versioned migrations (the migrations
directory is the source of truth; constraints the ORM cannot express live in
`prisma/migrations-extra/`). Environments MUST be reproducible from code.

### Article XVII — Type Safety & Boundary Validation

Strict static typing with no escape hatches: `strict`,
`noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `noImplicitOverride`,
`useUnknownInCatchVariables`, `verbatimModuleSyntax`. **`any` is prohibited.**
Every external boundary (HTTP request, webhook, third-party payload, user
input) MUST be runtime-validated before reaching business logic.

### Article XVIII — Quality Gates

Lint, type-check, tests, and contract checks gate every merge. A red gate
blocks the merge — no exceptions, no skipped hooks.

### Article XIX — Generated Clients Only

Application code (web, admin, mobile) consumes the generated API client only.
Bespoke fetch layers and hand-written API request/response types are
prohibited.

### Article XX — Frontend Testing & Contract-Driven Mocks

UI features require unit/component tests. HTTP is mocked from the API contract
(single mock layer, generated from OpenAPI) so mocks cannot drift; frontend
work may start against mocks before an endpoint exists.

---

## Cross-Cutting Requirements

- **Accessibility**: WCAG 2.2 AA is an acceptance criterion for all
  participant-facing surfaces (not an afterthought).
- **Internationalization**: vernacular-first (Hindi + regional languages);
  participant-facing strings are never hard-coded.
- **Default-deny**: ambiguity in permissions or policy resolves to denial plus
  an audit event.

---

## Compliance & Exceptions

1. **Plan gate** — every implementation plan MUST include a Constitution Check
   section evaluating the design against Articles I–XX before Phase 0 research
   and re-evaluating after design.
2. **Exception record** — a deviation requires a `Complexity Tracking` /
   exception entry in the feature's `plan.md` stating: the article violated,
   why the deviation is needed, the simpler compliant alternative considered,
   and why it was rejected. Unrecorded deviations are defects.
3. **Review** — exceptions are reviewed at each release cut; standing
   exceptions either get ratified as amendments or scheduled for removal.
4. **Amendments** — changes to this constitution bump the version below
   (semantic: MAJOR = article removed/redefined, MINOR = article added or
   materially expanded, PATCH = clarification) and require an entry in the Sync
   Impact Report kept in version control history.

**Version**: 1.0.0 | **Ratified**: 2026-06-11 | **Last Amended**: 2026-06-11
