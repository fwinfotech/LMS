# Implementation Plan: Live Class Sessions

**Feature ID:** `043-live-class-sessions`
**Inputs:** `speckit-prompts/043-live-class-sessions/plan.md` · spec: `specs/043-live-class-sessions/spec.md`

> Implement per `.specify/memory/constitution.md`. Run the **Constitution Check** before Phase 0 research
> and re-check after Phase 1 design (record any deviation in Complexity Tracking).

## Technical Context (fill all nine)

- **Language/Version:** TypeScript 5.9 strict (Node.js 24 LTS). *(Learner/instructor session UI lands on
  the React 19 web/mobile surfaces; this slice is backend-only — `apps/api` + a `apps/worker` step.)*
- **Primary Dependencies:** NestJS 11, Prisma 7 (`@prisma/adapter-pg`) via `@repo/database`,
  `@nestjs/swagger` (OpenAPI 3.1), `@repo/shared-kernel` (`Clock`, `IdGenerator`, `ForbiddenError`,
  `NotFoundError`, `UnauthorizedError`, `AuditRecordPort`), `@repo/jobs` (`appendToOutbox`), `class-validator`
  (internal DTOs), **Zod** at the inbound provider boundary, Node `crypto` (reuses 028's `verifyInbound`).
  Consumes `EnrollmentsService.isEnrolled` (015), `PolicyService.canManageResource`/`canManageMembers` +
  `Principal`/`CurrentUser`/`JwtAuthGuard` (auth), `ConsentService.isGranted` (009); **extends**
  `CalendarService.upcoming` (023) and writes 033's `ReminderSchedule`.
- **Storage:** PostgreSQL via `getClient('primary')` — new models `LiveSession`, `AttendanceRecord`,
  `Recording`, `OrgConferencingSetting`, `LiveProviderSignal`; reuses 033's `ReminderSchedule`
  (`leadKind='live_t15'`) and the 003 outbox table. Raw SQL `FOR UPDATE SKIP LOCKED` for the
  provision-pending picker (the worker step that retries provider create — D3), mirroring 028's
  `deliverDue`. Inbound at-most-once via unique `(source, external_id)` (mirrors `InboundWebhookEvent`).
- **Testing:** Vitest — unit (`joinState` window math, `SessionState` transitions, recording
  policy/consent gate, `verifyInbound` reuse), integration (schedule→provider-create + reminder write,
  reschedule rewrites `fireAt`, cancel voids reminder, inbound signal upserts attendance + dedup replay,
  recording fail-closed on absent consent, calendar surfaces the session), invariants-gate (enrolled-only
  join refusal, recording-consent fail-closed, cross-tenant isolation, provider-signal at-most-once).
  Contract coverage via the shared OpenAPI emit + `@repo/api-client` regen.
- **Target Platform:** api (NestJS `modules/live-sessions` — schedule/list/get/join/reschedule/cancel/
  attendance/recording/settings routes + the public inbound signal route) and worker (the
  `provisionPending` SKIP-LOCKED step).
- **Project Type:** SpecKit "Web application" within the 4-app monorepo; this slice touches `apps/api`
  (`modules/live-sessions`), a `apps/worker` step, and a small `modules/calendar` extension (the
  `'live_session'` event type). No `apps/mobile`/`apps/web`/`apps/admin` UI in this slice.
- **Performance Goals:** schedule acknowledged p95 < 800ms (provider create is attempted inline but failure
  degrades to pending, never blocks — D3); session/join read p95 < 250ms (single indexed `LiveSession`
  read + pure `joinState`); inbound signal verify+dedup+upsert p95 < 50ms (as 028's inbound budget).
- **Constraints:** tenant isolation (IV) on every session/attendance/recording query; resource-scoped
  authz (V) — enrolled-only join (015), host-only schedule/reschedule/cancel/roll (011 `ownerId` policy),
  own-attendance-only for learners; consent gate (VI) **fail-closed** on `live_recording` for recording
  access; append-only audit (II/IX) for schedule/reschedule/cancel/recording-available/rejected-signal;
  Zod at the inbound provider boundary (XVIII); typed errors 403 (consent/authz) / 409 (window-closed,
  invalid-state) / 422 (validation) / 404; `Idempotency-Key` on schedule/reschedule/cancel POSTs (X);
  pagination + `/v1` (X); timestamps stored UTC, rendered in viewer tz (XV). Host coordinates / provider
  secrets never logged or returned to learners (V).
- **Scale/Scope:** tens of live sessions per course per term; up to a few hundred concurrent participants
  per session producing join/leave signals; reminder fan-out bounded by enrolled-learner count per course;
  inbound signal volume bursty around session start/end; design for provider outage + signal retry storms.

## Constitution Check

- [x] Gate 1 (pre-research): no violations. Session lifecycle + join window + recording policy/consent are
  domain rules (Art. II), not controller logic; the conferencing provider sits behind a single port (Art.
  XII, FR-003); inbound signals are signature+freshness+dedup verified and acted on at most once (Art.
  VII/X, FR-007); every query carries `tenant_id` (Art. IV); enrolled-only/host-only/own-only authz in the
  application layer (Art. V); recording access is consent-gated fail-closed (Art. VI); state changes emit
  via the outbox, single-owner (Art. XIV); UTC store / tz render (Art. XV); typed errors + `/v1` +
  `Idempotency-Key` (Art. X); Zod at the external provider boundary (Art. XVIII).
- [x] Gate 2 (post-design): re-checked. Deviations (provider ships as a stub adapter; provision-pending
  uses Postgres SKIP LOCKED not BullMQ; the join window is computed-on-read not flipped by a job; the
  reminder reuses 033's `ReminderSchedule` via a `leadKind` value rather than a generalized polymorphic
  source column; calendar surfaces sessions via a live read-model extension not a projection table) are
  recorded in Complexity Tracking — all are scope reductions / pattern-reuses, not constitution
  violations. The recording-consent fail-closed gate (Art. VI/II) is invariant-tested.

## Design notes

- **data-model.md:** entities `LiveSession` (lifecycle + provider coords + recording flag), `AttendanceRecord`
  (idempotent per `(tenant, session, participant)`), `Recording` (provider playback ref), `OrgConferencingSetting`
  (one active provider + policy + window/reminder config), `LiveProviderSignal` (inbound dedup ledger). VOs:
  `SessionState`, `JoinWindow`, `JoinState` (pure `joinState(session, now)`), `OrgRecordingPolicy`,
  `ProviderMeeting`. Invariants INV-1..9 incl. enrolled+open join (INV-2), provider-signal at-most-once
  (INV-4), recording fail-closed consent (INV-6, headline). Events `LiveSessionScheduled/Rescheduled/Cancelled`
  via the 003 outbox. Reuses 033's `ReminderSchedule` (`leadKind='live_t15'`). New `live_recording` consent purpose.
- **contracts/:** REST under `/v1` — `POST/GET /v1/courses/{courseId}/live-sessions`, `GET/PATCH
  /v1/live-sessions/{id}`, `POST .../join`, `POST .../cancel`, `GET .../attendance` (host) + `.../attendance/me`
  (learner), `GET .../recording`, `GET/PUT /v1/live-sessions/settings`, and the public signature-authed
  `POST /v1/live-sessions/providers/{source}/signals`. Typed errors 403 consent/authz / 409 window-or-state /
  422 validation / 404. `Idempotency-Key` on schedule/reschedule/cancel. Regenerate `@repo/api-client`.
- **application:** `LiveSessionsService` use cases — `schedule` (authz → provider `createMeeting` → persist
  (pending on failure) → write reminders → emit `LiveSessionScheduled`), `reschedule`, `cancel`, `listForCourse`,
  `getSession`, `getJoinCoordinate` (enrolled + `joinState==='open'`), `attendanceRoll` (host),
  `myAttendance` (learner), `getRecording` (enrolled + consent fail-closed), `getSettings`/`updateSettings`,
  `receiveSignal` (verify → dedup-insert → upsert attendance / create recording), and the worker
  `provisionPending`. No HTTP/SQL/Redis in the service; transactional boundary wraps each persist + outbox
  append + reminder write.
- **infrastructure:** `PrismaLiveSessionRepository` (create/update + `appendToOutbox` in one tx; idempotent
  attendance upsert via the unique index, swallowing P2002; raw-SQL SKIP LOCKED provision-pending picker —
  the 028 `deliverDue` shape). Ports: `ConferencingProviderPort` (`Symbol('CONFERENCING_PROVIDER')`) with a
  default `HostedConferencingAdapter` stub bound in the module; inbound verification reuses 028's
  `verifyInbound`. Provider secret resolved per source from env `LIVE_PROVIDER_SECRET_<SOURCE>`.
- **presentation:** thin `LiveSessionsController` under `JwtAuthGuard` (`@CurrentUser()` supplies the
  `Principal`); a separate `LiveSignalController` with **no** JWT guard (signature is the auth, 028 pattern),
  Zod-validated body; `class-validator` DTOs on the authenticated routes; `Idempotency-Key` honored on the
  non-idempotent POSTs.
- **frontend:** none in this slice — the learner join card / instructor scheduler / attendance roll ship on
  the web + mobile surfaces over `@repo/api-client` (TanStack Query, design system, i18n, tz-correct, a11y).
- **observability:** spans for provider `createMeeting`, inbound signal verify, attendance upsert, recording
  access; log fields for tenant id, session id, course id, provider, signal source/externalId, join state
  (never host coordinates / provider secret / another participant's attendance); SLO signals for
  provision-pending depth, inbound rejection/dedup counts, reminder fire success, join-refusal rate.
- **quickstart.md:** schedule a session, observe the join entry point not-yet-open → open across the window,
  join as an enrolled learner (and refuse a non-enrolled one), post a signed participant signal and watch
  attendance accrue (and the replay dedup), post a recording-ready signal and prove fail-closed consent,
  reschedule/cancel and confirm the calendar + reminder reflect it, and verify tenant isolation.

## Complexity Tracking (deviations)

| Deviation | Why necessary | Simpler alternative rejected because |
|---|---|---|
| Conferencing provider ships as a deterministic stub adapter (`HostedConferencingAdapter`) behind `ConferencingProviderPort` | Real Zoom/Meet/BBB onboarding/credentials are unavailable at build time; the port keeps callers decoupled (FR-003) and keeps tests network-free | Hard-coding a specific provider SDK couples the platform to one service and blocks building/testing without live credentials (same reasoning as 028's `StubCredentialVerifier`) |
| Provision-pending retry uses Postgres `FOR UPDATE SKIP LOCKED` worker step, not BullMQ/Redis | Keeps the degraded-create recovery durable and transactional with session data, no extra infra for tests/local; survives a Redis outage (FR-002) | A separate Redis/BullMQ queue adds a moving part and a second source of truth for provisioning state; SKIP LOCKED gives the same at-least-once retry with one store (as 028's `deliverDue`) |
| Join window is computed-on-read (`joinState`), not a stored flag flipped by a scheduler | The window is a pure function of `startAt` + duration + org config; computing on read is always-consistent after a reschedule with no flip job (FR-005) | A persisted open-boolean needs a scheduler tick to flip it and risks staleness after a reschedule (same compute-on-read reasoning as 016's percentage / 023's live calendar) |
| Join reminder reuses 033's `ReminderSchedule` via a new `leadKind='live_t15'` value rather than generalizing its source to a polymorphic `(sourceType, sourceId)` | Delivers the clarified single 15-min reminder through the existing 033 pathway + its once-per-lead dedup (INV-6) without a 033 schema change; the live-session id is stored in the source column | A polymorphic-source refactor of 033's table is a cross-feature migration that can land later; blocking on it would couple this slice's delivery to a 033 change (carried follow-up) |
| Calendar surfaces sessions via a live read-model extension of 023's `upcoming` (a `'live_session'` type), not an outbox-projected `CalendarItem` table | 023 already aggregates live from source tables scoped by enrollment; a one-query extension stays always-consistent with reschedule/cancel at current scale (FR-009) | A projection table adds a consumer + invalidation surface for no read-latency win at session volumes |
| No attendance/recording outbox events; only schedule/reschedule/cancel are emitted | The calendar reads live and reminders are written inline at schedule time, so only schedule-change notifications need a consumer (FR-011/FR-012) | Emitting attendance/recording events no one consumes adds outbox surface for no benefit (the restraint 016 used by omitting `CourseCompleted`) |
