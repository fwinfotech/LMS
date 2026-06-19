# Implementation Plan: Gamification

**Feature ID:** `024-gamification`
**Inputs:** `speckit-prompts/024-gamification/plan.md` · spec: `specs/024-gamification/spec.md`

> Implement per `.specify/memory/constitution.md`. Run the **Constitution Check** before Phase 0 research
> and re-check after Phase 1 design (record any deviation in Complexity Tracking).

## Technical Context (fill all nine)

- **Language/Version:** TypeScript 5.9 strict (Node.js 24 LTS). (Learner-facing streak/badge UI surfaces
  were planned for React 19 / RN but are not part of this shipped backend slice.)
- **Primary Dependencies:** NestJS 11, Prisma 7 (@prisma/adapter-pg), `@nestjs/swagger`;
  `@repo/shared-kernel` (IdGenerator); `@repo/database` (Prisma client + test harness). No external
  third-party adapters; no Zod boundary schemas (all award inputs arrive as trusted internal calls).
- **Storage:** PostgreSQL — single `gamification_award` model carrying `tenant_id`, `learner_id`,
  `source_type`, `source_id`, `points`, optional `badge`, `created_at`. Summary uses a tenant+learner
  `findMany`; leaderboard uses a tenant-scoped `groupBy` sum ordered by points (top 20). (The plan's
  multi-model design — `badge_definition`, `achievement_rule`, `earned_badge`, `streak`,
  `points_balance`, `standings_entry` and raw-SQL `SKIP LOCKED` picking — was simplified to one
  idempotent award table; see Complexity Tracking.)
- **Testing:** Vitest — integration + invariant tests against local Postgres: idempotent points/badge
  awarding (dup ignored), org-scoped leaderboard ranking, and cross-organization isolation. Streak,
  opt-out, and standings-config tests from the plan are out of scope (those features were deferred).
- **Target Platform:** api (recognition summary `GET /v1/gamification/me`, leaderboard
  `GET /v1/gamification/leaderboard`). The `award` use case is exported for an outbox subscriber in the
  worker; that subscriber wiring is a documented follow-up.
- **Project Type:** SpecKit "Web application" structure — `apps/api` + `packages/*`. Backend-only slice;
  no new app shell, no UI components shipped in this slice.
- **Performance Goals:** points/badge appear in the learner's summary within 60 s of the milestone;
  event→award adds < 50 ms to the triggering action (designed to run off the request path); leaderboard
  + summary reads fast at expected per-tenant volumes (top-20 group-by).
- **Constraints:** tenant + learner isolation (IV) on every record and read; deterministic, idempotent
  awarding (II) via a `(tenant, learner, source_type, source_id)` unique key so replay is exact; `/v1`
  (X); reads scoped to the authenticated principal (V); no PII in logs. (Outbox subscriber + DLQ + Redis
  dedup envisioned by the plan are follow-ups since awarding currently happens via the exported service.)
- **Scale/Scope:** thousands of milestone events/day/tenant with bursty fan-out (a cohort finishing a
  course); per-learner points/badge totals plus an org-scoped top-20 leaderboard; deterministic
  re-computation is safe to re-run for backfill.

## Constitution Check

- [x] Gate 1 (pre-research): no violations. Art. II — recognition is deterministic (fixed
  milestone→points map; badge-earned-at-most-once enforced by a DB unique constraint). Art. IV — every
  award carries `tenant_id`; summary and leaderboard are tenant-filtered with no cross-org path.
  Art. V — reads scoped to the authenticated principal (own summary; own-org leaderboard). Art. X —
  `/v1`; reads only, so no non-idempotent POST and no `Idempotency-Key` needed. Art. XIV — the award
  use case is intended to be the single consumer of milestone events.
- [x] Gate 2 (post-design): re-checked. Deviations from the plan's richer design (single award table
  instead of six models; awarding via exported service rather than a wired worker outbox subscriber;
  streaks / opt-out / standings-config / authorable catalog deferred) are recorded in Complexity
  Tracking and as [NEEDS CLARIFICATION] in the spec.

## Design notes

- **data-model.md:** one `GamificationAward` record (learner × milestone-kind × milestone-id × points ×
  optional badge × earned-at). Invariants: "a milestone is recognized at most once per learner"
  (`@@unique(tenant_id, learner_id, source_type, source_id)`); "no recognition across organizations"
  (tenant filter on every query). Index `(tenant_id, learner_id)` for the summary read. Fixed
  milestone→points map: lesson_completed=10, course_completed=50, certificate_issued=100.
- **contracts/:** REST — `GET /v1/gamification/me` (my points + badges + award count) and
  `GET /v1/gamification/leaderboard` (org-scoped top-20 by points). Both require a JWT; no typed
  409/422 paths since both are reads. (Planned admin settings / standings-preference / badge-catalog
  routes were deferred.)
- **application:** `GamificationService` with `award` (idempotent — P2002 on the unique key is swallowed
  as "already awarded"), `myStats` (sum points, distinct badges, award count, tenant+learner scoped),
  and `leaderboard` (tenant-scoped group-by sum). Pure, deterministic milestone→points mapping.
- **infrastructure:** direct Prisma access via `getClient('primary')`; the `create` race is resolved by
  the unique constraint rather than an application lock. (Planned BullMQ queues, raw-SQL SKIP LOCKED
  picker, and Redis dedup/cache are follow-ups.)
- **presentation:** thin `GamificationController` under `JwtAuthGuard`; reads use `@CurrentUser()`
  principal for tenant + learner scoping.
- **frontend:** none in this slice (deferred to the learner dashboard surfaces in 030/036).
- **observability:** standard request logging via the platform; per-award SLO signals (success/failure,
  fan-out lag, dedup-hit rate) are a follow-up tied to the worker subscriber.
- **quickstart.md:** award a lesson + certificate for a learner, re-award the same source to confirm no
  duplicate, read `/v1/gamification/me` for the totals, and read `/v1/gamification/leaderboard` to see
  the org ranking.

## Complexity Tracking (deviations)

| Deviation | Why necessary | Simpler alternative rejected because |
|---|---|---|
| Single `gamification_award` table instead of the planned six models (badge_definition, achievement_rule, earned_badge, streak, points_balance, standings_entry) | Ship a deterministic, idempotent points+badge slice fast; the one-row-per-milestone shape captures points, badges, and the leaderboard with a single unique constraint | The richer model adds streaks/authorable catalog/standings-config that were not needed for the MVP; deferred as [NEEDS CLARIFICATION] |
| Awarding via exported `GamificationService` rather than a wired worker outbox subscriber | Keeps the idempotent award logic testable and available; subscriber wiring is mechanical | Wiring the outbox subscriber + BullMQ queue + DLQ before the award logic existed would have inverted the build order; documented as a follow-up |
| Idempotency via DB unique constraint (P2002 swallow) instead of Redis dedup keys + locks | The unique key is the source of truth and is race-safe without Redis | Redis-based dedup would be a second source of truth (Art. VIII concern) for no added safety here |
| Streaks, standings opt-out, per-org standings enablement, authorable badge catalog, revoked-milestone reconciliation deferred | Out of MVP scope; several were open [NEEDS CLARIFICATION] in the source prompt | Building unresolved/optional behavior speculatively risks rework once clarified |
