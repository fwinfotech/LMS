Implement per .specify/memory/constitution.md; run the Constitution Check before Phase 0 research and
re-check after Phase 1 design (record any deviation in Complexity Tracking).

Build a `gamification` module organized by business capability (Art. XII) that reacts to milestone
domain events from the transactional outbox to award streaks, badges, and (optionally) points
idempotently, plus an optional org-scoped leaderboard. The module is a downstream consumer only: it
subscribes to `LessonCompleted`/`CourseCompleted` (016) and `CertificateIssued` (020) via the outbox
(Art. XIV) — producing features never call it directly. Awarding is deterministic and re-runnable: the
same milestone history always yields the same badges, streak counts, and points, and re-processing a
milestone never double-awards. Notification of an earned badge is owned by 021 (this module emits its
own outbox events and lets 021 announce them). Ship streak/badge surfaces on learner dashboards
consuming the generated client.

Constitution Check (Gate 1 — pre-Phase 0): confirms compliance with Art. II (recognition derives from
domain rules in the domain layer — deterministic achievement rules, "a badge is earned at most once
per learner", "at most one streak day per calendar day", streak-reset and longest-ever invariants —
not from controllers or ad-hoc queries; covered by tests), Art. XIV (single subscriber owner: only this
module turns those milestone events into recognition; it emits `BadgeEarned`/`StreakExtended` via the
outbox rather than calling 021 directly), Art. VII (event→award fan-out and streak/leaderboard
recomputation are idempotent, retry-safe, DLQ-backed jobs off the request path; dedup by
milestone + learner + badge), Art. IV (every badge, streak, points balance, and standings entry carries
`tenant_id`, is tenant-filtered, with no cross-organization or cross-learner path; no ranking across
tenants), Art. V (a learner reads only their own recognition; standings opt-out and per-org enablement
are owner/admin-scoped in the application layer; no PII in logs), Art. VIII (Redis only for dedup keys,
locks, and cached leaderboard reads — never the source of award truth), Art. X (typed errors
403 authorization / 409 invalid-state / 422 validation; pagination on collection + leaderboard; `/v1`;
this feature exposes only read + small idempotent admin writes, so no money-style non-idempotent POST),
Art. XI (OpenAPI-first), Art. XV (badge text localized; streak day boundaries computed in the learner's
timezone), Art. XIII (award-job success/failure, fan-out lag, dedup hits, leaderboard-recompute latency
signals). Re-run the identical check at Gate 2 (post-Phase 1) and record any deviation in Complexity
Tracking.

Technical Context (fill all nine):
- Language/Version: TypeScript 5.9 strict (Node.js 24 LTS); streak/badge dashboard surfaces are React 19 / RN New Arch.
- Primary Dependencies: NestJS 11, Prisma 7 (@prisma/adapter-pg), Redis + BullMQ, @nestjs/swagger;
  `@repo/shared-kernel` (domain-event base, Result/Either, base VOs); `react-i18next` + `@repo/i18n` for
  localized badge text; `@repo/ui-web`/`@repo/ui-native` + TanStack Query v5 for the streak/badge UI. No
  external third-party adapters and no Zod boundary schemas (no untrusted external payloads — all inputs
  arrive as trusted internal outbox events).
- Storage: PostgreSQL — `badge_definition`, `achievement_rule`, `earned_badge`, `streak`, `points_balance`,
  `standings_entry` (or materialized leaderboard) models; raw SQL for `FOR UPDATE SKIP LOCKED` award-job
  picking and the hot leaderboard ranking + per-learner streak/collection reads; badge definitions and
  rules seeded as configurable rows.
- Testing: Vitest — unit (deterministic rule evaluation, badge-earned-at-most-once, one-streak-day-per-
  calendar-day in learner timezone, streak extend/reset/longest-ever, points totaling, opt-out exclusion,
  standings scoping), integration (Prisma repos, raw-SQL leaderboard + streak reads, outbox subscriber,
  award job handlers against fakes), contract (OpenAPI + regenerated `@repo/api-client`), async (event→
  award idempotency, per-milestone/badge dedup, retry/backoff, DLQ, replay determinism), load (leaderboard
  ranking + collection read p95 under fan-out volume), and safety-invariant tests (Art. II) for the
  no-duplicate-badge and one-streak-day-per-day invariants in `test:invariants:gate`.
- Target Platform: api (badge collection, streak view, leaderboard, admin badge catalog reads) + worker
  (milestone-event-subscriber / award / leaderboard-recompute modes); shared streak/badge UI on learner
  dashboards.
- Project Type: SpecKit "Web application" structure — `apps/api` + `apps/worker` + `packages/*`; this is a
  backend-first feature that ships streak/badge components into `@repo/ui-web`/`@repo/ui-native` (the 4-app
  monorepo extension), adding no new app shell of its own — no mobile-only directory is created.
- Performance Goals: badge appears in the learner's collection within 60 s of the milestone in ≥ 99% of
  cases; event→award fan-out adds < 50 ms to the triggering action (fully off the request path); p95
  leaderboard + streak/collection read < 200 ms.
- Constraints: tenant + learner isolation (IV) on every record; deterministic awarding (II) so replay is
  exact; single outbox subscriber + own emitted events (XIV); idempotent/retry-safe jobs with DLQ (VII);
  per-milestone/badge dedup; localized badge text + timezone-correct streak boundaries (XV); pagination +
  `/v1` (X); Redis cache for leaderboard reads is never the source of truth (VIII); audit append-only
  (II/IX) on admin standings-enablement and any manual award/revocation; no PII in logs.
- Scale/Scope: thousands of milestone events/day/tenant with bursty fan-out (e.g. a cohort finishing a
  course); per-learner streaks and badge collections plus an org-scoped leaderboard ranked over a chosen
  period; deterministic re-computation must be safe to re-run for backfill or reconciliation.

Design notes:
- data-model.md: `BadgeDefinition` + `AchievementRule` (deterministic predicate over milestone counts /
  course / certificate), `EarnedBadge` (learner × badge × triggering milestone × earned-at; unique per
  learner+badge), `Streak` aggregate (current count, longest-ever, last-qualifying-day, timezone) with VOs
  `StreakCount`, `DayKey` (learner-timezone calendar day); `PointsBalance`, `StandingsEntry`/materialized
  leaderboard; invariants "a badge is earned at most once per learner", "at most one streak day per
  calendar day", "current streak resets but longest-ever never decreases", "no recognition across
  organizations"; emits domain events `BadgeEarned`, `StreakExtended`, `PointsAwarded` via the outbox
  (Art. XIV) for 021 to consume. Prisma models with `tenant_id` + tenant-aware indexes (+ learner, badge
  uniqueness, leaderboard score/period); soft-delete default; reuse 002 conventions (no new append-only
  triggers).
- contracts/: REST in OpenAPI 3.1 — `GET /v1/gamification/me` (my streak + recent badges),
  `GET /v1/gamification/badges` (my earned collection, paginated), `GET /v1/gamification/badge-definitions`
  (catalog), `GET /v1/gamification/leaderboard` (org-scoped, period-filtered, paginated),
  `PUT /v1/gamification/standings-preference` (opt out/in), and admin `PUT /v1/gamification/settings`
  (enable/disable standings per org). Typed errors: 403 authorization, 409 invalid-state, 422 validation;
  regenerate `@repo/api-client`. No non-idempotent money-style POST; small admin writes are idempotent by
  resource state.
- application: use cases `HandleMilestoneEvent` (evaluate rules, award badges, extend streak, total points
  idempotently), `RecomputeLeaderboard`, `GetMyRecognition`, `GetEarnedBadges`, `GetLeaderboard`,
  `SetStandingsPreference`, `UpdateOrgGamificationSettings`, and `ReconcileRevokedMilestone` (per the spec
  reconciliation question); transactional boundaries wrap award + streak + outbox-event writes; no
  HTTP/SQL/Redis in use cases (Art. III); rule evaluation is pure and deterministic.
- infrastructure: Prisma repos implementing domain ports; BullMQ queues `gamification.award` and
  `gamification.leaderboard` with retry/backoff + DLQ + missed-tick alarms; raw-SQL `SKIP LOCKED` award-job
  picker + leaderboard ranking query; Redis only for dedup keys (milestone + learner + badge), award locks,
  and a short-TTL cached leaderboard read (invalidated on recompute; never source of truth, Art. VIII);
  outbox subscriber registration as the sole owner of those milestone events.
- presentation: thin controllers; DTOs validated by the global ValidationPipe; tenant-scope +
  learner-ownership guards; admin-scoped guard on org settings; pagination on collection + leaderboard;
  no PII in logs.
- frontend: streak ring + badge-collection + recent-achievement components in `@repo/ui-web` and
  `@repo/ui-native`, surfaced on the learner dashboard/home and a leaderboard view, over `@repo/api-client`
  via TanStack Query; design-system styled (streak ring uses the `drawRing`/`pulse` motion, disabled under
  reduced-motion); localized badge text; timezone-correct streak labels; a11y (keyboard, SR-announced
  badge-earned and streak count, reduced-motion).
- observability: spans for event handling + award + leaderboard recompute; log fields learner + tenant +
  badge + milestone + outcome (no PII); SLO signals award-job success/failure, fan-out lag, dedup-hit rate,
  leaderboard-recompute latency, DLQ depth (Art. XIII).
- quickstart.md: emit a `CourseCompleted` event, watch the subscriber award the matching badge and extend
  the learner's streak exactly once, re-emit the same event and confirm no duplicate badge, view the
  updated org leaderboard, and confirm an opted-out learner is absent from it.

Backend per references/backend-stack.md, frontend per references/frontend-stack.md, UI per references/design-system.md (@repo/design-tokens + @repo/ui-web/@repo/ui-native). OpenAPI-first (XI), clean/hexagonal (XII), strict TS (XVII), Zod for external payloads (XVIII). Per Article XX enumerate the tests this feature ships (incl. safety-invariant tests, Art. II). Run the constitution compliance check at both gates.
