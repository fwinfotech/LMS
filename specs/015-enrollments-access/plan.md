# Implementation Plan: Enrollments & Access

**Feature ID:** `015-enrollments-access`
**Inputs:** `speckit-prompts/015-enrollments-access/plan.md` · spec: `specs/015-enrollments-access/spec.md`

> Implement per `.specify/memory/constitution.md`. Run the **Constitution Check** before Phase 0 research
> and re-check after Phase 1 design (record any deviation in Complexity Tracking).

Build an `enrollments` capability module (NestJS 11, clean/hexagonal per Art. XII) that owns the
learner→course access relationship and is the authority other features consult to gate course content.
The headline safety invariant (Art. II, `test:invariants:gate`): an enrollment belongs to exactly one
organization — its `tenant_id`, its learner, and its course all share the same tenant, and no
cross-tenant enrollment can be created, read, or modified. Enroll enforces that invariant, checks
eligibility (published-course-in-tenant) at enroll time, consults the default-allow entitlement port
introduced by 008 (filled by 029), is idempotent (a tenant-unique active-enrollment constraint +
reactivate-on-conflict), and emits `LearnerEnrolled` through the transactional outbox (Art. XIV). The
feature never calls notifications/calendar/progress directly; content access is exposed as
`isEnrolled(...)` other features call.

## Technical Context (fill all nine)

- **Language/Version:** TypeScript 5.9 strict (Node.js 24 LTS). (No new web UI in this slice — the
  learner enroll flow ships with feature 030; React 19 / `apps/web` was scoped in the source plan but
  deferred — see Complexity Tracking.)
- **Primary Dependencies:** NestJS 11, Prisma 7 (@prisma/adapter-pg), `@repo/jobs` (transactional outbox
  via `appendToOutbox`), `@repo/shared-kernel` (AggregateRoot, DomainEvent, typed-error taxonomy, Clock /
  IdGenerator / AuditRecordPort ports), @nestjs/swagger (OpenAPI 3.1 → `@repo/api-client`); consumes the
  008 `EntitlementPort` and the 011 course read model via in-process ports.
- **Storage:** PostgreSQL — Prisma model `Enrollment` (`tenantId`, `courseId`, `learnerId`, `status`
  active/withdrawn, `enrolledAt`, `withdrawnAt`) with `@@unique([tenantId, courseId, learnerId])`
  guaranteeing at-most-one enrollment per learner-course in a tenant; the outbox row is written in the
  same transaction as the enrollment insert/update. No raw SQL needed.
- **Testing:** Vitest — unit (Enrollment aggregate events, reactivate/withdraw transitions), integration
  (Prisma repo against local Postgres: idempotent self-enroll, refuse-unpublished, entitlement-denial
  path, admin-enroll vs learner-forbidden, withdraw→re-enroll reactivation), plus the
  one-organization-per-enrollment + idempotency invariants in `test:invariants:gate`.
- **Target Platform:** api (enrollments module + outbox producer + `isEnrolled` access decision). Worker
  consumes the outbox generically (no enrollment-specific worker logic). No web/admin/mobile dir in this
  slice.
- **Project Type:** SpecKit "Web application" structure — backend `apps/api/src/modules/enrollments`. UI
  is deferred to later experience features (030 web learner enroll flow).
- **Performance Goals:** p95 < 300ms for single self-enroll and the `isEnrolled` access check; p95 < 500ms
  for enroll including the outbox write.
- **Constraints:** tenant isolation (IV) — every query filtered by `tenantId`, learner defaults to the
  actor and course tenant is verified via the published-in-tenant lookup; resource-scoped authz in the
  application layer (V) — self-enroll/self-withdraw for the learner, enroll/withdraw-others gated by
  `PolicyService.canManageMembers`; entitlement port consulted, default-allow (V); machine-readable typed
  errors — 403 not-authorized / entitlement-denied, 404 course-not-enrollable / enrollment-not-found (X);
  `/v1` on all routes, rate-limited enroll (X); `LearnerEnrolled` emitted only via the outbox (XIV);
  append-only audit on enroll/withdraw (II/IX).
- **Scale/Scope:** tens of thousands of enrollments per org; high-read access checks gating content reads
  across the platform.

## Constitution Check

- [x] Gate 1 (pre-research): no violations. II (one-tenant enrollment invariant owned by the aggregate +
  proven by the gate), III (`EnrollmentsService` is pure orchestration over ports — no HTTP/SQL/Redis),
  IV (tenant-filtered queries + published-in-tenant verification, no cross-tenant path), V (self vs
  admin/owning-instructor authz + default-allow entitlement port), X (typed errors, `/v1`, rate-limited
  enroll), XIV (outbox-only `LearnerEnrolled`/`LearnerWithdrawn`), XI (OpenAPI-first), XVII (strict TS),
  II/IX (append-only audit on enroll/withdraw), XX (test plan incl. one-org + idempotency invariants).
- [x] Gate 2 (post-design): re-checked — see Complexity Tracking for accepted deviations from the source
  plan (idempotency mechanism, route shape, deferred batch/list/UI/origin/capacity).

## Design notes

- **data-model.md:** `Enrollment` aggregate root with the invariant "belongs to exactly one organization"
  (tenant carried on the row; learner/course tenant verified at enroll time) and a status state machine
  (`active ↔ withdrawn`, re-enroll allowed from `withdrawn` via `reactivate`). Domain events
  `LearnerEnrolled` (on enroll/reactivate) and `LearnerWithdrawn`. Prisma model with
  `@@unique([tenantId, courseId, learnerId])`, `@@index([tenantId, learnerId])`,
  `@@index([tenantId, courseId])`; outbox-insert in the enroll transaction.
- **contracts/:** REST routes in OpenAPI 3.1 — `POST /v1/courses/:courseId/enroll` (self or admin-enroll,
  optional `learnerId` in body, rate-limited), `POST /v1/courses/:courseId/withdraw` (self or
  admin-withdraw), `GET /v1/me/enrollments` (the actor's active enrollments). Typed errors: 403
  not-authorized / entitlement-denied, 404 course-not-enrollable / enrollment-not-found. Regenerate
  `@repo/api-client`. (Source plan proposed `POST /v1/enrollments`, a batch
  `POST /v1/courses/:id/enrollments`, course-roster `GET`, `DELETE /v1/enrollments/:id`, and an explicit
  `/access` route — the as-built shape is the verb-on-course form above; access is an in-process port, not
  a route. See Complexity Tracking.)
- **application:** `EnrollmentsService` use cases `enroll` (validate published-in-tenant → consult
  entitlement (default-allow) → reactivate existing or create new, idempotent + race-safe → audit),
  `withdraw` (find → withdraw → audit), `listMine`, and `isEnrolled` (the access decision content features
  call). Clock + IdGenerator injected; one transactional write boundary per mutation; events emitted via
  the outbox in the repo create/save path; no HTTP/SQL/Redis inside the service (Art. III).
- **infrastructure:** `PrismaEnrollmentRepository` implementing the domain `EnrollmentRepository` port
  (create/save drain `pullEvents()` into the outbox in-transaction; `findByLearnerCourse`, `listByLearner`,
  `isActive` all tenant-scoped); `PrismaCourseLookup` implementing `CourseLookupPort.isPublished`; the
  `EntitlementPort` adapter is the 008 `DefaultEntitlementAdapter` (default-allow until 029 supplies
  paywall rules); audit via the shared `AuditRecordPort`. Idempotency is enforced by the partial-unique
  active constraint (`@@unique`) plus reactivate-existing and a create-conflict catch that returns the
  race winner. No direct calls to notifications/calendar/progress.
- **presentation:** thin `EnrollmentsController` (`@Controller({ version: '1' })`, `JwtAuthGuard`); a
  small `EnrollDto` (optional `learnerId`, class-validator); `@RateLimit(30, 60)` on enroll; the
  self-vs-admin policy check lives in the application layer.
- **frontend:** none in this slice; the learner catalog→enroll flow and enrollment-management views ship
  with feature 030 (web) over `@repo/api-client` (source plan's `apps/web` scope deferred).
- **observability:** structured logs/spans on enroll/withdraw/access-check and outbox enqueue, carrying
  correlation IDs and `enrollment_id`/`course_id`/`learner_id`/`tenant_id` (no PII).
- **quickstart.md:** seed a demo tenant + learner + published course, self-enroll, repeat the enroll
  (expect exactly one active enrollment), attempt a cross-tenant access check (expect false), admin-enroll
  a learner, withdraw (expect access lost then re-enroll reactivates), and observe `LearnerEnrolled`
  written to the outbox per new enrollment.

## Complexity Tracking (deviations)

| Deviation | Why necessary | Simpler alternative rejected because |
|---|---|---|
| Routes are `POST /v1/courses/:id/{enroll,withdraw}` + `GET /v1/me/enrollments` (not the source plan's `POST /v1/enrollments`, batch `/enrollments`, `DELETE /v1/enrollments/:id`, course-roster `GET`, `/access` route) | Verb-on-course is the minimal surface the MVP needs; access is an in-process port (`isEnrolled`), not a public route. | The fuller REST surface adds endpoints with no current consumer; the roster/admin views land with 030/031. |
| Idempotency via `@@unique([tenantId, courseId, learnerId])` + reactivate-existing + create-conflict catch, not an `Idempotency-Key` interceptor | The natural key already guarantees at-most-one enrollment and survives concurrent races without a separate dedup store. | An `Idempotency-Key` header would add a Redis dependency for a constraint the DB already enforces. |
| No `origin` (self/admin/invite) attribute on `Enrollment` | Self vs admin is derived from the actor at call time and audited; invitation-based enrollment is out of MVP scope. | Persisting `origin` with no invite flow or consumer is speculative (deferred per source-prompt open question). |
| No per-course capacity / waitlist (FR-014) and no dedicated transfer (FR-015) | No capacity model exists at launch; transfer = withdraw + re-enroll. | Building capacity/waitlist/transfer with no requirement clarified would be speculative (deferred). |
| Single-learner enroll (no batch endpoint) and learner-self list only (no admin course-roster) | The MVP slice is self/admin single enroll + the learner's own list; entitlement gating and the one-tenant invariant are the load-bearing parts. | Batch + roster add surface with no MVP consumer; deferred to the admin/web experience features. |
| No web UI in this slice (source plan scoped `apps/web`) | This is the backend enrollment authority; the catalog→enroll UX ships with the web experience feature 030. | Building UI here would couple the backend slice to a frontend not yet scaffolded. |
| `verbatimModuleSyntax` / `exactOptionalPropertyTypes` off in `apps/**` | NestJS DI relies on emitted decorator metadata / type imports. | Inherited bootstrap deviation (recorded in 001); enabling them breaks DI metadata. |
