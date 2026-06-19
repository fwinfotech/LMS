# Implementation Plan: Course Completion Event (Single Source of Truth)

**Feature ID:** `034-course-completed-event`
**Inputs:** `speckit-prompts/034-course-completed-event/plan.md` · spec: `specs/034-course-completed-event/spec.md`

> Implement per `.specify/memory/constitution.md`. Run the **Constitution Check** before Phase 0 research
> and re-check after Phase 1 design (record any deviation in Complexity Tracking).

## Technical Context (fill all nine)

- **Language/Version:** TypeScript 5.9 strict (Node.js 24 LTS). *(No UI is built in this slice — the
  learner "completed" badge is part of the existing progress/course-player surface; this slice is the
  backend completion latch + event.)*
- **Primary Dependencies:** NestJS 11, Prisma 7 (@prisma/adapter-pg), `@nestjs/swagger`,
  `@repo/shared-kernel` (Clock/IdGenerator), `@repo/jobs` (transactional outbox via `appendToOutbox`,
  `runOnce` effectively-once dedup, `InMemoryEventBus`/`OutboxDispatcher` relay from 003). Extends 016's
  `ProgressService.recordCompletion`/`computeFor`; supplies a `CourseCompletionPort` consumed in-process
  by certificates (020). Worker (`apps/worker`) registers the single `CourseCompleted` subscriber.
- **Storage:** PostgreSQL — new model `CourseCompletion` (the durable one-time latch) with a tenant-aware
  unique index `(tenant_id, learner_id, course_id)`. The `LessonCompletion` model and on-read progress
  (016) are unchanged. The 003 `OutboxEvent` table is reused to emit `CourseCompleted`; the 003
  `ProcessedMessage` table backs effectively-once subscriber handling.
- **Testing:** Vitest — unit (the latch decision: "reached 100% AND not already latched"), integration
  (first-time latch + single `CourseCompleted` outbox row; repeated completions / re-reads emit no
  second latch or event; latch survives adding/removing countable lessons; the `CourseCompleted`
  subscriber issues a certificate effectively-once under redelivery), invariants-gate (exactly-one latch
  per `(tenant, learner, course)` and no cross-tenant latch/event; certificate-before-completion still
  refused). Contract coverage via the shared OpenAPI emit (one new read route).
- **Target Platform:** api (NestJS `modules/progress` extension) + worker (`CourseCompleted` subscriber).
- **Project Type:** SpecKit "Web application" structure; this slice touches `apps/api` and `apps/worker`
  only.
- **Performance Goals:** the latch+emit runs inside the existing `recordCompletion` write path —
  acknowledged p95 < 350ms (one extra count + at-most-one insert + at-most-one outbox row); the
  `CourseCompleted` → certificate/badge effects land off the request path via the outbox relay (target
  < 5s end-to-end at the default 1s relay interval). Completion-fact read p95 < 200ms (single indexed
  lookup).
- **Constraints:** tenant isolation (IV) on every latch query and on the event `tenantId`; the latch is a
  domain invariant — **at-most-one `CourseCompletion` per `(tenant, learner, course)`** and **exactly one
  `CourseCompleted` event ever** (II); emission via the transactional outbox in the same tx as the latch
  insert (VII/XIV); a **single subscriber owns `CourseCompleted`** (XIV) and is effectively-once via
  `runOnce` (VII); typed errors only on the new read route (404 when no completion fact); `/v1`;
  timestamps stored UTC, `completedAt` immutable. No net-new PII beyond 016/020, so no extra consent gate.
- **Scale/Scope:** at most one latch per `(learner, course)` (bounded by enrollments); the latch insert
  fires at most once per learner-course over the course's lifetime; `CourseCompleted` volume equals the
  number of distinct first-completions (far lower than `LessonCompleted`). Countable-lesson set up to
  ~300 per course (012 scale).

## Constitution Check

- [x] Gate 1 (pre-research): no violations. The latch decision and at-most-once rule live in the domain
      (`CourseCompletion` aggregate + the unique-index-backed latch); the use case stays pure
      (`ProgressService` gains no HTTP/SQL/Redis — the insert+outbox happen in the Prisma repo); every
      query carries `tenant_id`; the event is emitted only through the 003 outbox in the same tx as the
      latch; `CourseCompleted` has a single subscriber owner (worker) which is effectively-once via
      `runOnce`; Prisma for the CRUD/tx; typed errors; `/v1`. No new PII → no consent gate.
- [x] Gate 2 (post-design): re-checked. The one-time-latch policy (Clarifications) is honored — later
      content changes never delete the latch nor re-emit; certificates stay valid. 020's certificate
      invariant (`no cert before completion`) is preserved: issuance still verifies via the completion
      fact / `computeFor`, and now is additionally *driven* by the `CourseCompleted` subscriber.
      Deviations (no learner re-completion cycle, no completion-criteria config, no public "list my
      completed courses" route, no migration of historical 100%-but-unlatched learners) are scope
      reductions recorded in Complexity Tracking, not constitution violations.

## Design notes

- **data-model.md:** new entity `CourseCompletion` (id, tenantId, learnerId, courseId, completedAt) — the
  durable one-time latch; unique `(tenantId, learnerId, courseId)`. Domain value: the latch decision
  `shouldLatch(percentage, alreadyLatched) = percentage === 100 && !alreadyLatched`. Invariants:
  at-most-one latch per `(tenant, learner, course)` (DB unique + P2002 → idempotent no-op), immutable
  `completedAt`, latch never deleted when the countable set later changes. Event: `CourseCompleted` via
  the 003 outbox in the same tx as the latch insert, on first latch only. Migration adds the
  `course_completion` table only; no append-only triggers (the latch is immutable by construction, not by
  trigger).
- **contracts/:** one new read route under `/v1` —
  `GET /v1/courses/{courseId}/completion` (the authoritative completion fact: `{ completed: boolean,
  completedAt: string | null }`). No new write route — the latch is a side-effect of the existing
  `POST …/lessons/{lessonId}/complete` (016). Internal contracts: the `CourseCompleted` event envelope,
  the `CourseCompletionPort` consumed by 020, and the worker's single-owner subscriber registration.
  OpenAPI 3.1; `@repo/api-client` regenerated.
- **application:** `ProgressService.recordCompletion` is extended to, after recording the lesson
  completion and recomputing progress, call a new `maybeLatchCourseCompletion(actor, courseId, progress)`
  which — when `percentage === 100` — asks the repository to latch idempotently. The latch decision is
  pure; the insert + outbox write live in the repository (Art. III — no SQL in the service). A new query
  `getCompletion(actor, courseId)` returns the fact. The `CourseCompletionPort` (`isCompleted` /
  `completedAt`) is the in-process signal 020 consumes.
- **infrastructure:** `PrismaCourseCompletionRepository.latch(input)` runs in a tx: `create` the
  `CourseCompletion` row and `appendToOutbox` a `CourseCompleted` event; P2002 on the unique index is
  swallowed so a concurrent/repeat latch neither inserts a second row nor emits a second event (mirrors
  016's `record`). `findFact(tenant, learner, course)` powers the read route and the
  `CourseCompletionAdapter` (implements `CourseCompletionPort` for 020).
- **presentation:** thin read endpoint on the existing `ProgressController` under `JwtAuthGuard`; the
  principal supplies tenant + learner; own-completion read only. No `Idempotency-Key` (the only mutation
  is the already-idempotent 016 `complete` POST).
- **worker:** in `apps/worker`, register a single-owner `CourseCompleted` handler on the
  `InMemoryEventBus` driving the `OutboxDispatcher`. The handler fans out (effectively-once via `runOnce`
  keyed `messageId = outbox row id`, `handler = 'course-completed'`) to: certificate issuance (020),
  gamification award (024, `sourceType: 'course_completed'`), and a completion notification (021/033).
  Each downstream effect is itself idempotent on its own key, so redelivery is safe even if `runOnce`
  is bypassed.
- **frontend:** none in this slice — the learner-visible "Completed" state and date render in the
  existing progress/course-player surface over `@repo/api-client` once the new read route is generated.
- **observability:** the latch insert and event emission inherit the platform correlation-ID logging;
  `CourseCompleted` carries `{ learnerId, courseId, completedAt }` (no PII). The subscriber emits a
  metric per fan-out target (cert issued / badge awarded / notification sent) and routes failures to the
  outbox DLQ via the existing dispatcher backoff.
- **quickstart.md:** enroll + complete every countable lesson, observe exactly one `CourseCompletion`
  row and one `CourseCompleted` outbox row; re-send a completion and re-read progress (no second latch /
  event); add a new countable lesson (latch + certificate persist, no re-emit, percentage drops below
  100); drive the worker subscriber twice over the same event (one certificate, idempotent).

## Complexity Tracking (deviations)

| Deviation | Why necessary | Simpler alternative rejected because |
|---|---|---|
| One-time latch only — no learner re-completion cycle after new content | Confirmed policy in Clarifications: completion is permanent per learner+course; later content never un-completes or re-fires | A re-open/re-complete cycle would re-invalidate certificates and re-emit events, exactly the drift this slice removes; out of scope this release |
| No public "list my completed courses" collection route | The single per-course fact (`GET …/completion`) plus 020's existing `GET /v1/me/certificates` already cover the learner view; consumers read the fact in-process | A new paginated collection route adds API surface no consumer needs yet; can be added when a dashboard requires it |
| No backfill/migration of learners already at 100% but never latched | 016 only ever computed on read, so there is no historical "completed moment" to preserve; the latch establishes the fact going forward on the next completion event | A backfill job would have to synthesize a `completedAt` it cannot know accurately and could mass-fire `CourseCompleted`; deferred as a documented follow-up |
| No configurable completion criteria | Inherited from 016: "all countable (published, non-deleted) lessons complete" = `percentage === 100`; this slice only latches that signal | Configurable criteria add a config aggregate with no current consumer (D3 in 016) |
| Certificate issuance is *driven by* the event but still *verifies* the fact | 020's `no cert before completion` is a sacrosanct invariant (Art. II GATE); the subscriber issues, but `CertificatesService.issue` keeps its `computeFor`/fact guard as defense in depth | Removing the guard and trusting the event alone would let a bug in event payloads breach the GATE invariant |
| `CourseCompleted` fan-out lives in the worker subscriber, not in the producer | Art. XIV — the producer (progress) must not call certificates/gamification/notifications directly; the single subscriber owns the event | Direct cross-feature calls from `ProgressService` would re-introduce the coupling this slice exists to remove |
