# Lumen LMS Constitution

This constitution governs all specification, planning, and implementation work for the Lumen LMS.
It is written for both humans and AI agents. Each Article states a **MUST/SHOULD rule** and its
**Rationale**. The `/speckit.plan` Constitution Check gate validates every plan against these
Articles before Phase 0 research and again after Phase 1 design.

Article numbering is **anchored** for cross-project consistency: **XI** Contract-First, **XII**
Clean/Hexagonal, **XVII** Strict TypeScript, **XIX** Frontend, **XX** Testing.

---

## Core Principles

### Article I — Spec-Driven Development & Constitutional Supremacy
**MUST.** Every change flows through the SpecKit loop (`specify → clarify → plan → tasks → analyze →
implement`). This constitution supersedes all other practices, habits, and conveniences. When any
guidance conflicts with an Article, the Article wins; deviations require a recorded justification in
the plan's Complexity Tracking and an amendment if they recur.
**Rationale.** A single source of governing truth keeps autonomous, feature-by-feature development
coherent across many sessions and contributors.

### Article II — Domain Integrity & Invariants
**MUST.** Business rules live in the domain layer, never only in controllers or database constraints.
The following **safety invariants** are sacrosanct and covered by the `test:invariants:gate`: an
enrollment belongs to exactly one organization; a submission cannot be graded before it exists; a
certificate cannot be issued before completion criteria are met; a course cannot be published while
required content is missing; audit and consent records are append-only; protected personal-data flows
are denied when consent is absent.
**Rationale.** These are the rules whose violation corrupts data or breaks trust; they must be
enforced in code and proven by tests, not assumed.

### Article III — Use-Case Purity
**MUST.** Each application use case does one thing: validate preconditions, call repositories/gateways
through interfaces, wrap transactional work, emit events, return a clean output model. Use cases
**MUST NOT** contain HTTP/transport code, raw SQL, direct Redis calls, response formatting, or send
email except through a gateway.
**Rationale.** Thin, single-purpose use cases are testable, composable, and free of framework leakage.

### Article IV — Multi-Tenancy & Isolation
**MUST.** Every tenant-scoped record carries `tenant_id` with tenant-aware indexes. Tenant identity is
**explicit in the application layer** and never inferred implicitly from the database alone. Every
tenant-scoped query filters by tenant; no operation may read or write across tenants. Per-tenant
fair-use limits guard against noisy neighbors.
**Rationale.** Isolation designed in from day one prevents the most damaging class of multi-tenant bug
— cross-organization data leakage.

### Article V — Security
**MUST.** Use a secure authentication strategy (session or JWT) with refresh-token **rotation,
reuse-detection, and server-side revocation**. Authorization is **RBAC plus resource-scoped
(ownership/ABAC) checks enforced in the application layer**, not only in controllers. Apply rate
limiting, CSRF protection for cookie flows, secrets management outside code, and encryption-at-rest
for sensitive fields. **Never** log secrets, tokens, or unredacted PII.
**Rationale.** Flat role checks and controller-only authorization leak data within a tenant; defense
in depth at the right layer is non-negotiable for an education platform handling minors' data.

### Article VI — Privacy, Consent & DPDP Compliance
**MUST.** Maintain an append-only consent ledger (who/what/basis/timestamp/evidence). Deny protected
personal-data flows when the required consent is absent. Honor data-subject rights (access/export and
erasure). Reconcile erasure with append-only audit via **crypto-shredding/pseudonymization**, never by
deleting audit rows.
**Rationale.** India's DPDP regime and basic user trust require provable consent and a lawful path to
erasure that does not destroy the tamper-evident audit trail.

### Article VII — Reliable Async & Scheduling
**MUST.** All jobs are idempotent and retry-safe. Use a transactional outbox for event side-effects,
`SELECT … FOR UPDATE SKIP LOCKED` for durable picking, and BullMQ + Redis when delayed durability or
retry control is needed. Provide DLQs and missed-tick operational alarms. Long-running work **MUST
NOT** block API requests; search indexing is asynchronous and off the request path.
**Rationale.** Reliability under load comes from moving side-effects off the request path with
exactly-once-effective semantics.

### Article VIII — Caching Correctness
**MUST.** Redis is a cache and coordinator, **never a source of truth**. Define TTLs explicitly,
namespace keys, invalidate on write, and treat cache misses as normal. Correctness **MUST NOT** depend
on the cache.
**Rationale.** A cache that the system depends on for correctness is a distributed-state bug waiting
to happen.

### Article IX — Persistence Discipline
**MUST.** Use Prisma for CRUD, transactional writes, repositories, and migrations; use raw SQL for hot
queries, reporting, row locking, queue picking, and aggregation. Index intentionally, keep
transactions short, avoid N+1, use read replicas for heavy reporting, default to **soft-delete**, and
keep audit/consent append-only via `prisma/migrations-extra/append_only.sql`.
**Rationale.** Matching the tool to the query keeps the system both correct and fast as it grows.

### Article X — API & Error Semantics
**MUST.** Expose resource-oriented REST (nouns; verbs only for non-CRUD domain actions). Return stable
DTOs and **machine-readable error codes** with correlation IDs; never leak stack traces. Map domain
errors to typed responses (e.g. 403 missing-consent, 409 invalid-state-transition, 422 validation).
Require an **`Idempotency-Key`** on all non-idempotent POST domain actions. Provide standard
**pagination/filter/sort** and a `/v1` URL version with a minimum-supported-client check.
**Rationale.** Predictable, idempotent, versioned APIs are what make the generated client and the
lagging mobile app safe to evolve.

### Article XI — Contract-First API  *(anchored)*
**MUST.** OpenAPI 3.1 is the single source of truth, generated via `@nestjs/swagger`. Every route is
documented; schema changes are intentional and reviewed. Clients consume the generated
`@repo/api-client`; **no one hand-writes request/response types**, and the client stays in sync with
the API.
**Rationale.** One authoritative contract eliminates an entire class of frontend/backend drift bugs.

### Article XII — Clean / Hexagonal Architecture  *(anchored)*
**MUST.** Organize by business capability with ports-and-adapters. Dependencies point inward
(frameworks → adapters → application → domain). The domain layer imports no NestJS, Prisma, Redis,
HTTP, or third-party infrastructure. Controllers are thin; infrastructure implements interfaces
defined by the application or domain.
**Rationale.** Inward-pointing dependencies make business rules durable and infrastructure
replaceable.

### Article XIII — Observability & Operability
**MUST.** Emit OpenTelemetry traces (HTTP, DB, queues, external calls), Pino structured logs with
correlation IDs, and Sentry errors. Expose health/readiness. Monitor the required operational signals
(request/DB latency, queue lag, job success/failure, retry counts, missed ticks, webhook failures,
search-indexing lag, notification-delivery failures, grading latency) and document SLOs.
**Rationale.** You cannot operate or scale what you cannot see.

### Article XIV — Domain Events & Outbox
**MUST.** Represent important state changes as domain events emitted through the transactional outbox.
Each event has a **single subscriber owner** (e.g. notifications subscribes to the outbox); producing
features **MUST NOT** call other features directly.
**Rationale.** Decoupled, reliably-delivered events keep features independently buildable and prevent a
web of direct cross-feature calls.

### Article XV — Internationalization & Localization
**MUST.** Resolve locale at the boundary. Store timestamps in UTC and render in the user's timezone.
Localize templates, certificates, and notifications; format currency/number per locale (INR default).
Value objects with temporal meaning (e.g. `DueDate`) carry explicit timezone semantics.
**Rationale.** For an India-market product, timezone-correct deadlines and localized content are
correctness and adoption requirements, not polish.

### Article XVI — Accessibility & Design System
**MUST.** Meet WCAG 2.1 AA / GIGW. Consume `@repo/design-tokens` and `@repo/ui-web`/`@repo/ui-native`
— do not fork styles. Support light/dark themes and honor `prefers-reduced-motion`.
**Rationale.** Accessibility and a single design system are baseline quality for public-education
software and prevent UI drift across apps.

### Article XVII — Strict TypeScript  *(anchored)*
**MUST.** TypeScript 5.9 in strict mode across backend **and** frontend: no `any`, plus
`noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `noImplicitOverride`,
`useUnknownInCatchVariables`, and `verbatimModuleSyntax`. The build fails on type errors.
**Rationale.** The compiler is the cheapest, fastest test; strictness catches whole bug classes before
runtime.

### Article XVIII — Validation at the Boundary
**MUST.** Validate internal requests with `ValidationPipe` (`whitelist: true`,
`forbidNonWhitelisted: true`) using class-validator/class-transformer. Validate **all untrusted
external payloads** (DigiLocker/CRS, third-party webhooks, callbacks) with **Zod** at the boundary,
before data reaches the application layer.
**Rationale.** Untrusted input is validated once, at the edge, so the core can trust its inputs.

### Article XIX — Frontend Architecture  *(anchored)*
**MUST.** Web/admin are React 19 + Vite SPAs; mobile is bare React Native (New Architecture).
**TanStack Query v5 owns server state**; server state is never duplicated into a client store (light
Zustand/Context only where genuinely needed). Routing is React Router v7 (web) / React Navigation v7
(mobile). Consume the generated client only. Account for offline expectations on mobile.
**Rationale.** A consistent, query-cache-centric frontend keeps state predictable and the codebase
uniform across surfaces.

### Article XX — Testing & Quality Gates  *(anchored)*
**MUST.** Use Vitest. Practice test-first for domain rules and use cases. Cover integration
(repositories, transactions, raw SQL, job handlers, adapter boundaries), contract (OpenAPI output,
generated-client compatibility, schema stability), async (retries, idempotency, dedup, delayed jobs,
missed ticks), and load (p95/p99, throughput, contention) tests. The `test:invariants:gate` and CI
gate must pass on every PR; satisfy the production-readiness checklist before launch.
**Rationale.** Gates that run unattended on every PR are what let the supervised authoring loop move
fast without regressions.

### Article XXI — Incremental Delivery & Branch Discipline
**MUST.** Deliver every feature/slice through exactly one branch and one PR tagged with its ID; never
batch slices. Follow the per-slice lifecycle: **branch → implement → `pnpm gate` (typecheck + lint +
build + unit + integration + invariants) green → commit → merge to `main` → next slice.** A slice is
"done" only once it is merged to `main`; finished branches are never left unmerged, and `main` is kept
releasable at all times. Hard-gated slices additionally wait for their named invariant suites before
they begin.
**Rationale.** Merging each completed slice keeps `main` the single current source of truth, surfaces
integration problems immediately, and makes the autonomous feature-by-feature workflow auditable.
This rule is project-agnostic and is intended to carry into every Lumen-family project's constitution.

---

## Additional Standards

### Operating model
- **One PR per feature**, branch/title tagged with the feature ID; features are not batched.
- **Per-slice lifecycle (Art. XXI):** branch → build → `pnpm gate` → commit → **merge to `main`** →
  next. A slice is done only when merged to `main`; never leave a finished branch unmerged.
- **Hard gates** (e.g. grading, certificates, billing) do not begin until their named invariant suites
  are green.
- The supervised checkpoints are `/speckit.clarify` (where used) and `/speckit.analyze`; CI is the
  unattended gate.

### Deployment posture
Start as a modular monolith / small set of services (API + worker). The deployable units —
API, worker, scheduler, webhook-consumer, search-indexer, analytics-ingestion — are separable but not
prematurely split. Scale in order: optimize schema/queries → cache → move work to workers → read
replicas → search service → separate analytics → split services only when necessary.

---

## Governance

This constitution supersedes all other practices. Amendments are proposed via PR, must state the
rationale and migration impact, and require approval before merge. Versioning is semantic:
**MAJOR** for a backward-incompatible principle change or removal, **MINOR** for a new principle or
materially expanded guidance, **PATCH** for clarifications. Every `/speckit.plan` runs the Constitution
Check at both gates; unjustified violations block the plan.

- **Version:** 1.1.0
- **Ratified:** 2026-06-14
- **Last amended:** 2026-06-14 (added Article XXI — Incremental Delivery & Branch Discipline)
