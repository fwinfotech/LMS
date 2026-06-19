# Implementation Plan: Learning Paths & Programs

**Feature ID:** `051-learning-paths-programs`
**Inputs:** `speckit-prompts/051-learning-paths-programs/plan.md` · spec: `specs/051-learning-paths-programs/spec.md`

> Implement per `.specify/memory/constitution.md`. Run the **Constitution Check** before Phase 0 research
> and re-check after Phase 1 design (record any deviation in Complexity Tracking).

## Technical Context (fill all nine)

- **Language/Version:** TypeScript 5.9 strict (Node.js 24 LTS). *(No UI ships in this slice — the learner
  program-track view and the author program-builder land in the web surface later; this slice is the
  backend higher-order curriculum: program authoring, cross-course gating, program enrollment/progress,
  and the spanning program credential.)*
- **Primary Dependencies:** NestJS 11, Prisma 7 (`@prisma/adapter-pg`), `@nestjs/swagger`,
  `class-validator`, `@repo/shared-kernel` (`AggregateRoot`, typed errors `ForbiddenError`/`NotFoundError`,
  `Clock`, `IdGenerator`, `AuditRecordPort`), `@repo/jobs` (transactional outbox via `appendToOutbox`,
  `runOnce` effectively-once dedup, the worker `OutboxDispatcher` relay from 003), `@repo/database`. Public
  verification code uses Node `crypto` (`randomBytes`), matching 020. **Composes** (does not re-derive):
  `CoursesService.publish` lifecycle + an `isPublished(tenantId, courseId)` course lookup (011/015's
  `CourseLookupPort` pattern) for member validation; `EnrollmentsService.enroll`/`isEnrolled` (015) for the
  per-course access a program implies; the 034 `CourseCompletion` latch + `CourseCompleted` outbox event
  as the single source of truth for "course done"; `ProgressService.computeFor` (016) only where a live
  read is convenient. The worker registers a single new `CourseCompleted` **consumer** for program
  recompute (alongside the existing certificate/gamification fan-out, not replacing it).
- **Storage:** PostgreSQL — new models `Program`, `ProgramMember` (ordered membership + optional/required
  flag), `ProgramPrerequisite` (cross-course edge over members), `ProgramCompetency` +
  `ProgramCompetencyCourse` (competency map), `ProgramEnrollment`, and `ProgramCredential` (the spanning
  credential, mirroring 020's `Certificate`). All tenant-aware. Program progress is **computed on read**
  from the 034 latch set (no stored percentage), mirroring 016/034. Plain Prisma CRUD inside
  `$transaction`s that also append to the 003 outbox; raw SQL only for the per-member completed-count
  aggregate if the read budget demands it (computed on read by default). The 003 `OutboxEvent` /
  `ProcessedMessage` tables are reused.
- **Testing:** Vitest — unit (the gating decision `isUnlocked(memberPrereqs, completedCourseIds)`, the
  acyclic-prerequisite check `assertNoCycle`, the required-set progress `programPercentage(doneRequired,
  totalRequired)` clamp/round/zero-total, the completion decision `isProgramComplete`), integration
  (publish refusal on empty/un-titled program; foreign/unpublished member refused; idempotent program
  enroll + lazy first-course grant via `EnrollmentsService.enroll`; a later course unlocking on
  `CourseCompleted` and being granted; progress recompute against the current required set; single
  program credential issued once required set complete; latch survives member removal), invariants-gate
  (`program.invariant.test.ts`: no-credential-before-program-completion, single active credential per
  `(tenant, program, learner)`, no cross-tenant program/member/enrollment/credential, no saveable
  prerequisite cycle or non-member prerequisite, gated course never granted). Contract coverage via the
  shared OpenAPI emit.
- **Target Platform:** `apps/api` (NestJS `modules/programs`) + `apps/worker` (the `CourseCompleted`
  program-recompute consumer). No new web/mobile in this slice.
- **Project Type:** SpecKit "Web application" — `apps/api` + `apps/worker` + `packages/*`. Follows the
  layered `domain` / `application` / `infrastructure` / `presentation` module shape used by 011/015/016;
  the credential reuses 020's compact aggregate pattern.
- **Performance Goals:** program authoring writes p95 < 300ms; program enroll (incl. lazy first-course
  grant) p95 < 400ms; program progress read p95 < 300ms (one indexed latch-set read + the cached member
  set); program-completion evaluation off the request path via the `CourseCompleted` consumer, target
  < 5s end-to-end at the 1s relay interval; credential issuance p95 < 300ms; public credential
  verification p95 < 200ms under the rate limit.
- **Constraints:** tenant isolation (IV) on every program/member/prereq/competency/enrollment/credential
  query and on every event `tenantId`; resource-scoped authoring authz in the application layer (V) via
  `PolicyService.canManageResource` (program author/owner or org-admin); domain-enforced invariants (II) —
  acyclic cross-course prerequisites, gated course never unlocked early, program complete only when the
  whole **required** set is latched, at-most-one active program enrollment and at-most-one active program
  credential per `(tenant, program, learner)`, program credential **latches** (never re-evaluated by later
  member-set changes); access always flows through 015 (FR-007 fail-closed — a still-gated course is never
  granted); outbox events (VII/XIV) `ProgramPublished` and `ProgramCompleted`, each single-owner;
  `CourseCompleted` consumed by exactly one program subscriber; append-only audit (II/IX) on publish and
  credential issuance; public credential verification rate-limited (30/min via the 001 `@RateLimit`
  decorator) and non-enumerable (24-hex serial); typed errors 403 (not author / gated course) / 404
  (program or member not found) / 409 (publish-when-incomplete, prerequisite cycle) / 422 (validation);
  `Idempotency-Key` on the non-idempotent authoring POSTs; `/v1`; timestamps stored UTC. No net-new PII
  beyond 015/020 (the credential records the same learner identity a course certificate does), so no extra
  consent gate.
- **Scale/Scope:** tens of programs per organization; a program holds up to ~50 member courses; a learner
  in a handful of programs; `CourseCompleted` recompute touches only the programs whose member set
  contains the completed course (bounded by a `(tenant, course)` member index). Program-credential volume
  equals distinct program completions (far lower than course completions).

## Constitution Check

- [x] Gate 1 (pre-research): no blocking violations. Art. II GATE invariants (no-credential-before-program-
      completion, single-active credential, gated-course-never-unlocked, acyclic cross-course prereqs) live
      in the domain (`Program` / `ProgramMember` aggregates + the gating/cycle/completion pure functions)
      and are covered by `test:invariants:gate`. Art. III: `ProgramsService` validates preconditions and
      orchestrates ports with no HTTP/SQL/Redis. Art. IV: every query carries `tenantId`. Art. V:
      authoring gated by `PolicyService`; public verify rate-limited + non-enumerable. Art. VII/XIV:
      `ProgramPublished` / `ProgramCompleted` emitted only through the 003 outbox in the same tx, each with
      a single subscriber owner; `CourseCompleted` consumed by exactly one program subscriber, effectively-
      once via `runOnce`. Art. IX: Prisma CRUD/tx; soft-delete default on the authored aggregates; the
      credential is permanent (latch) by construction. Art. X: typed errors, `Idempotency-Key`, `/v1`.
      Deviations recorded below.
- [x] Gate 2 (post-design): re-checked. The Clarifications are honored — **lazy** per-course grant
      (FR-007, never bypassing 015), **all-required-with-optional-members** completion rule (FR-017), and
      the **latch** semantics for an issued program credential while in-flight learners track the current
      required set (FR-018). Composition over 034's single completion source is preserved: program gating
      and progress read the `CourseCompletion` latch, never re-deriving course completion. Deviations (no
      numeric N-of-M rule, no program catalog/discovery surface beyond the publish event, no branded
      credential document, computed-on-read progress with no stored aggregate) are scope reductions
      recorded in Complexity Tracking, not constitution violations.

## Design notes

- **data-model.md:** `Program` aggregate (`lifecycleState: draft | published`, title, description, owner)
  with ordered `ProgramMember`s (gap-free `position`, `required` default true), `ProgramPrerequisite`
  edges (member→member, acyclic), `ProgramCompetency` + `ProgramCompetencyCourse` map, `ProgramEnrollment`
  (`@@unique(tenant_id, program_id, learner_id)`), and `ProgramCredential` (mirrors 020 `Certificate`:
  public 24-hex `serial`, `issuedAt`, `@@unique(tenant_id, program_id, learner_id)`). Value objects:
  `ProgramPercentage` (clamp 0..100), the gating decision `isUnlocked`, the cycle check `assertNoCycle`,
  the completion decision `isProgramComplete`. Read model `ProgramProgress`
  (`{ percentage, completedRequired, totalRequired, nextCourseId, earnedCompetencyIds }`) computed on read
  from the 034 latch set + the current required member set. Invariants and the Prisma blocks (+ the
  `program_member` `(tenant_id, course_id)` index for the recompute fan-out) in `data-model.md`. Migration
  adds the new tables only; the credential row is immutable by construction (no append-only trigger
  needed, matching 020/034).
- **contracts/:** REST under `/v1` — authoring: `POST /v1/programs`, `PATCH /v1/programs/:id`,
  `PUT /v1/programs/:id/members` (set ordered members + optional flags), `PUT /v1/programs/:id/prerequisites`,
  `PUT /v1/programs/:id/competencies`, `POST /v1/programs/:id/publish`, `POST /v1/programs/:id/unpublish`;
  learner: `POST /v1/programs/:id/enroll` (idempotent), `GET /v1/programs/:id/progress` (own),
  `GET /v1/me/program-credentials`; public: `GET /v1/program-credentials/verify?serial=` (unauth,
  rate-limited). Typed errors 403/404/409/422; `Idempotency-Key` on the non-idempotent authoring + enroll
  POSTs. OpenAPI 3.1; `@repo/api-client` regenerated. Internal contracts: the `ProgramPublished` /
  `ProgramCompleted` event envelopes and the `CourseCompleted` program-recompute consumer.
- **application:** `ProgramsService` orchestrates ports — `create`/`update`/`setMembers`/`setPrerequisites`
  /`setCompetencies` (author policy → validate member published+same-tenant via the course lookup →
  acyclic-prereq check → persist), `publish` (required-content rule → audit + `ProgramPublished` outbox),
  `enroll` (idempotent program enrollment → **lazy** grant of every currently-unlocked member via
  `EnrollmentsService.enroll`), `getProgress` (compose `ProgramProgress` from the 034 latch set),
  `evaluateCompletion` (driven by the `CourseCompleted` consumer: recompute, grant newly-unlocked members,
  issue the program credential once the required set is latched, emit `ProgramCompleted`). No HTTP/SQL in
  the service (Art. III).
- **infrastructure:** `PrismaProgramRepository` / `PrismaProgramEnrollmentRepository` /
  `PrismaProgramCredentialRepository` implement the domain ports; writes wrap the Prisma write +
  `appendToOutbox` in one `$transaction`. A `CourseLookupAdapter` (`isPublished`, `sameTenant`) reads 011
  courses; a `CourseCompletionAdapter` reads 034's latch set (`completedCourseIds(tenant, learner)`); an
  `EnrollmentGrantAdapter` wraps `EnrollmentsService.enroll` so a member's access always flows through 015.
  Conflict on the unique credential/enrollment constraint is caught and resolved by re-reading the winner
  (race-safe idempotency, the 015/020 pattern).
- **presentation:** thin `ProgramsController` under `JwtAuthGuard`; DTOs validated by the global
  `ValidationPipe` (`whitelist`, `forbidNonWhitelisted`); authoring routes consult `PolicyService`; the
  public verify route carries `@RateLimit(30, 60)` and no guard; `Idempotency-Key` accepted on the
  non-idempotent POSTs.
- **frontend:** none in this slice; `GET /v1/programs/:id/progress` and `GET /v1/me/program-credentials`
  are consumed by the learner program-track surface and the author program-builder added later, over
  `@repo/api-client`.
- **observability:** program publish and credential issuance write `AuditRecord`s
  (`program.published` / `program-credential.issued`) with tenant + actor + resource id + metadata (no
  PII/serial). `ProgramPublished` / `ProgramCompleted` carry program/learner identifiers only; the
  `CourseCompleted` consumer logs the recompute with correlation ids; SLO signals: program-progress read
  latency, recompute lag, credential-issuance success/failure.
- **quickstart.md:** author a two-course program with a B-requires-A prerequisite, publish it (one
  `ProgramPublished` event), enroll a learner (A granted, B withheld), complete A (B unlocks + is granted
  via 015), complete B (one program credential issued, idempotent on re-evaluate), verify the serial, and
  prove the negative/tenant-isolation paths.

## Complexity Tracking (deviations)

| Deviation | Why necessary | Simpler alternative rejected because |
|---|---|---|
| Program progress computed on read (no stored `ProgramProgress` aggregate / percentage) | Mirrors 016/034: progress derives cheaply from the 034 latch set over the current required member set, staying always-consistent with member changes (FR-010/018) with no recompute job | A stored aggregate needs invalidation on every member/latch change and risks staleness; deferred until read volume demands a cache (Art. VIII) |
| Completion rule is "all required members, author-markable optional" — no numeric N-of-M | The Clarifications fix this rule; optional flag is the standard extension and keeps the required-set math a simple ratio | A numeric N-of-M config adds an authoring surface and a rule engine no consumer asked for |
| No program catalog / discovery / browse endpoint | Discoverability is satisfied by the `ProgramPublished` outbox event (downstream catalog/search owns indexing, Art. XIV); learners reach a program by id | A bespoke list/search route here would duplicate the catalog feature and the search-indexer's responsibility |
| Spanning credential is a single `ProgramCredential` row (serial + status), no branded PDF/QR/signing | Scoped to the issuance + verification safety core, matching 020; document rendering carries a worker + object-storage + render toolchain not needed to prove the GATE invariant | A placeholder document adds dependencies without exercising any new safety property; deferred as a follow-up |
| Program credential **latch** has no revoke route in this slice | FR-018 makes an issued program credential permanent and never re-evaluated; a revoke path is out of scope here (unlike 020's per-course revoke) | Adding revoke now would imply a lifecycle the spec explicitly forbids for the spanning credential |
| Lazy per-course grant routed through `EnrollmentsService.enroll` (no direct access write) | FR-007 fail-closed: access must flow through 015's authority and never reach a still-gated course | Pre-creating all enrollments up front (or writing access directly) would grant gated courses and bypass 015 |
| Reuse the 034 `CourseCompleted` event for recompute; no new program-level lesson/course signal | 034 is the single source of truth for "course done"; the program subscriber composes it (FR-009), never re-deriving completion | Re-deriving course completion in this module would duplicate 016/034 and risk divergence |
