# Tasks: Gamification

**Feature ID:** `024-gamification` · plan: `specs/024-gamification/plan.md`

> One test task per code task (Art. XX). `[P]` = parallelizable (independent files). Tag each task with
> its capability ID(s) where applicable. Build in layer order.
> Reflects what was ACTUALLY built: a single idempotent `GamificationAward` model + `GamificationService`
> (award / myStats / leaderboard) + a thin read controller, tested by integration + invariant tests.

## Phase 1 — Setup
- [x] T001 [setup] Add `gamification` module under `apps/api/src/modules/gamification` (single-file
  module per the small-module pattern); reuse `ID_GENERATOR` token and the auth `Principal`/guards. [GAM]

## Phase 2 — Schema & data model
- [x] T010 [schema] Add `GamificationAward` Prisma model (`tenant_id`, `learner_id`, `source_type`,
  `source_id`, `points`, `badge?`, `created_at`) with `@@unique(tenant_id, learner_id, source_type,
  source_id)` and `@@index(tenant_id, learner_id)`; update the test-harness TRUNCATE list. [GAM]
- [x] T011 [test] Invariant test: a repeated `(learner, source_type, source_id)` is awarded at most once
  (no duplicate points/badge) — covered in `gamification.invariant.test.ts`. [GAM]

## Phase 3 — Domain (pure)
- [x] T020 [domain] Deterministic milestone→points map (lesson_completed=10, course_completed=50,
  certificate_issued=100) and the `SourceType` typing; badge is an optional label on the award. [GAM]
- [x] T021 [test] Determinism asserted via the integration test (10 + 100 = 110 for a known history). [GAM]

## Phase 4 — Application (use cases)
- [x] T030 [app] `GamificationService.award` (idempotent — swallow Prisma P2002 on the unique key as
  "already awarded"), `myStats` (sum points, distinct badges, award count; tenant+learner scoped),
  `leaderboard` (tenant-scoped group-by sum, top 20, ranked). [GAM]
- [x] T031 [test] Use-case integration tests: idempotent award (dup ignored), summary totals, and
  leaderboard ranking — `gamification.invariant.test.ts`. [GAM]

## Phase 5 — Infrastructure (adapters)
- [x] T040 [infra] Direct Prisma access via `getClient('primary')`; idempotency enforced by the DB unique
  constraint (no Redis dedup/lock — see Complexity Tracking). [GAM]
- [x] T041 [test] Integration test against local Postgres (skipped when no `TEST_DATABASE_URL`). [GAM]

## Phase 6 — Presentation
- [x] T050 [api] `GamificationController` under `JwtAuthGuard`: `GET /v1/gamification/me` and
  `GET /v1/gamification/leaderboard`, both scoped via `@CurrentUser()` principal; `@ApiTags` for OpenAPI. [GAM]
- [x] T051 [test] Cross-organization isolation test: a learner reading under a different tenant sees 0
  points (Art. IV) — `gamification.invariant.test.ts`. [GAM]

## Phase 7 — Wire & cross-module
- [x] T060 [wire] Register `GamificationModule` (imports `AuthModule`; exports `GamificationService` so a
  worker outbox subscriber can award via it). [GAM]
- [ ] T061 [wire][follow-up] Wire the worker outbox subscriber as the single owner of
  `LessonCompleted`/`CourseCompleted` (016) and `CertificateIssued` (020) → `award` (Art. XIV). Currently
  the service is exported but the subscriber is not wired. [GAM]

## Deferred (specified, not built this slice)
- [ ] T070 Daily streaks (current/longest, timezone-aware day boundaries, reset window) — FR-011.
- [ ] T071 Standings opt-out + per-org enable/disable of standings — FR-012.
- [ ] T072 Authorable badge-definition / achievement-rule catalog + admin reads — FR-013.
- [ ] T073 Revoked-milestone reconciliation (e.g. certificate revoked) — FR-014.
- [ ] T074 Emit `BadgeEarned`/`PointsAwarded` outbox events for 021 to announce.
- [ ] T075 Learner dashboard streak-ring + badge-collection UI surfaces.

## Safety invariants (Art. II — must be in `test:invariants:gate`)
- [x] INV-1 A given `(tenant, learner, source_type, source_id)` milestone is recognized at most once —
  no duplicate points or badge on replay (enforced by the unique constraint; asserted by the dup-ignored
  integration test).
- [x] INV-2 No recognition crosses organizations — a learner never sees or is ranked against another
  organization's awards (tenant filter on every read; asserted by the cross-org test).
