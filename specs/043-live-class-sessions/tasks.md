# Tasks: Live Class Sessions

**Feature ID:** `043-live-class-sessions` · plan: `specs/043-live-class-sessions/plan.md`

> One test task per code task (Art. XX). `[P]` = parallelizable (independent files). Tag each task with
> its capability ID(s) where applicable. Build in layer order. Backend-only slice (`apps/api`
> `modules/live-sessions` + a `apps/worker` step + a `modules/calendar` extension); no UI this slice.

## Phase 1 — Setup
- [ ] T001 [setup] Create `apps/api/src/modules/live-sessions` with `domain/`, `application/`,
  `infrastructure/`, `presentation/` folders and `live-sessions.tokens.ts` exporting
  `LIVE_SESSION_REPOSITORY` and `CONFERENCING_PROVIDER` (`Symbol('CONFERENCING_PROVIDER')`) tokens. [LIVE]
- [ ] T002 [setup] [P] Register `LIVE_PROVIDER_SECRET_<SOURCE>` env lookup helper in
  `apps/api/src/modules/live-sessions/infrastructure/provider-secret.ts` (resolve signing secret per
  source, mirroring 028's per-source secret resolution; never log the resolved value). [LIVE]

## Phase 2 — Schema & data model
- [ ] T010 [schema] Add Prisma models `LiveSession`, `AttendanceRecord`, `Recording`,
  `OrgConferencingSetting`, `LiveProviderSignal` to `packages/database/prisma/schema.prisma` per
  data-model.md (UTC datetimes, soft-delete on `LiveSession`, all tenant-scoped); indexes
  `LiveSession (tenant_id, course_id, start_at)`, `(tenant_id, provider_meeting_id)`,
  `(tenant_id, state, start_at)`; uniques `AttendanceRecord (tenant_id, session_id, participant_id)`,
  `Recording (tenant_id, session_id, provider_asset_id)`, `OrgConferencingSetting (tenant_id)`,
  `LiveProviderSignal (source, external_id)`. Generate one migration; update the test-harness TRUNCATE
  list with `live_session`, `attendance_record`, `recording`, `org_conferencing_setting`,
  `live_provider_signal`. [LIVE]
- [ ] T011 [test] Schema/invariant test `live-sessions.schema.invariant.test.ts`: duplicate
  `(source, external_id)` provider-signal insert raises P2002; duplicate attendance
  `(tenant, session, participant)` upsert stays one row; one `OrgConferencingSetting` per tenant; a read
  under a foreign tenant returns 0 rows (append-only `AuditRecord` rows not deletable). [LIVE]
- [ ] T012 [schema] Register the `live_recording` consent purpose in the 009 purpose catalogue (seed /
  purpose-registration path) so `ConsentService.isGranted(tenant, participant, 'live_recording')`
  resolves false-on-absent. [LIVE]
- [ ] T013 [test] Integration test `live-recording-consent.purpose.test.ts`: `isGranted` for
  `live_recording` returns false when no consent row exists and true once granted. [LIVE]

## Phase 3 — Domain (pure)
- [ ] T020 [domain] Value objects in `domain/`: `SessionState` (transitions `scheduled→live`,
  `live→ended`, `scheduled→cancelled`, `live→cancelled`; `ended`/`cancelled` terminal; reschedule only
  from `scheduled`), `JoinWindow` (`opensAt = startAt − preOpenMinutes`,
  `closesAt = startAt + duration + postEndMinutes`), `OrgRecordingPolicy` (`off | optional`),
  `ProviderMeeting` (`{ providerMeetingId, joinUrl, hostUrl }`). [LIVE]
- [ ] T021 [test] Unit test `domain/session-state.test.ts` + `domain/join-window.test.ts`: legal/illegal
  transitions, reschedule-only-from-scheduled, window math with default 15/30 and custom org config. [LIVE]
- [ ] T022 [domain] Pure `joinState(session, now)` in `domain/join-state.ts` returning
  `cancelled → not_ready (provisioning≠ready / no joinUrl) → not_yet_open (now<opensAt) →
  open (opensAt≤now≤closesAt) → closed (now>closesAt)`; `joinUrl` surfaced only when `open`. [LIVE]
- [ ] T023 [test] Unit test `domain/join-state.test.ts`: each state boundary (cancelled, pending-provider,
  pre-open, exactly-at-open, at-close, after-close) and that the coordinate is withheld outside `open`. [LIVE]
- [ ] T024 [domain] Ports + typed errors in `domain/`: `LiveSessionRepository` and
  `ConferencingProviderPort` (`createMeeting`/`updateMeeting`/`endMeeting`/`getRecording`) interfaces;
  errors `SessionForbiddenError` (403), `JoinWindowClosedError` (409, carries `joinState`/`opensAt`),
  `InvalidSessionStateError` (409), `RecordingNotPermittedError` (409),
  `RecordingConsentRequiredError` (403, machine code distinct from enrollment). [LIVE]
- [ ] T025 [test] Unit test `domain/errors.test.ts`: each typed error maps to its HTTP status + machine
  code and `JoinWindowClosedError` carries `joinState`/`opensAt`. [LIVE]
- [ ] T026 [domain] [P] `recordingAccessAllowed(policy, recordingEnabled)` policy helper enforcing
  INV-7 (`recordingEnabled=true` only when policy `optional`; `off` forces false). [LIVE]
- [ ] T027 [test] Unit test `domain/recording-policy.test.ts`: `off` rejects opt-in, `optional` permits,
  default policy is `off`. [LIVE]

## Phase 4 — Application (use cases)
- [ ] T030 [app] `LiveSessionsService.schedule` in `application/live-sessions.service.ts`: authz via
  `PolicyService.canManageResource` over `course.ownerId`; enforce recording policy (INV-7); attempt
  provider `createMeeting` (persist `pending_provider` on failure — D3); persist session +
  `appendToOutbox('LiveSessionScheduled')` + write one `ReminderSchedule` (`leadKind='live_t15'`,
  `fireAt=startAt−reminderLeadMinutes`) per enrolled learner in one tx; `audit.record('live.scheduled')`;
  Clock + IdGenerator injected. [LIVE]
- [ ] T031 [test] Use-case test `application/schedule.test.ts`: schedules with provider up (ready) and
  down (pending_provider, still succeeds); reminder rows written per enrolled learner; recording opt-in
  refused under policy `off` (`RecordingNotPermittedError`); non-instructor refused
  (`SessionForbiddenError`). [LIVE]
- [ ] T032 [app] `LiveSessionsService.reschedule` (only from `scheduled` → `InvalidSessionStateError`):
  `provider.updateMeeting`, rewrite pending `ReminderSchedule.fireAt` (no past-dated fire),
  `appendToOutbox('LiveSessionRescheduled')`, `audit.record('live.rescheduled')`; and `cancel`
  (→`cancelled`, void pending reminder, `appendToOutbox('LiveSessionCancelled')`,
  `audit.record('live.cancelled')`, idempotent on already-cancelled). [LIVE]
- [ ] T033 [test] Use-case test `application/reschedule-cancel.test.ts`: reschedule rewrites `fireAt`
  (INV-8, no past fire) and refuses non-`scheduled` state; cancel voids reminder + is idempotent; both
  refuse non-instructor. [LIVE]
- [ ] T034 [app] `LiveSessionsService.getSession` / `listForCourse` (enrolled-or-host visibility,
  paginated/sorted by `startAt`) returning the caller-appropriate `SessionView` with computed `joinState`
  (learner view never carries `hostUrl`/`providerMeetingId`), and `getJoinCoordinate` (enrolled +
  `joinState==='open'` else `JoinWindowClosedError`/`SessionForbiddenError`; host gets `hostUrl`). [LIVE]
- [ ] T035 [test] Use-case test `application/get-join.test.ts`: enrolled learner gets `joinUrl` only when
  open; non-enrolled refused (INV-2); learner view omits host coordinate (INV-3); host receives
  `hostUrl`; closed/not-yet-open/not-ready/cancelled each raise `JoinWindowClosedError` with `joinState`. [LIVE]
- [ ] T036 [app] `LiveSessionsService.attendanceRoll` (host-only) and `myAttendance` (learner reads only
  their own `AttendanceRecord`, `{ attended: false }` when none — INV-9). [LIVE]
- [ ] T037 [test] Use-case test `application/attendance.test.ts`: host sees the full roll; a learner is
  refused the roll and only ever reads their own record (INV-9). [LIVE]
- [ ] T038 [app] `LiveSessionsService.getRecording` (enrolled-or-host + consent fail-closed via
  `ConsentService.isGranted(tenant, participant, 'live_recording')`; `RecordingConsentRequiredError` on
  absent consent; `{ available: false }` when none/not-ready). [LIVE]
- [ ] T039 [test] Use-case test `application/get-recording.test.ts`: enrolled + consent-granted gets
  `playbackUrl`; consent-absent fail-closed refusal (INV-6, headline); non-enrolled refused; not-ready
  yields `{ available: false }`. [LIVE]
- [ ] T03A [app] `LiveSessionsService.getSettings` / `updateSettings` (org admin via
  `PolicyService.canManageMembers`; lazy-upsert default `OrgConferencingSetting`; validate
  `recordingPolicy ∈ {off,optional}` and positive window/reminder minutes). [LIVE]
- [ ] T03B [test] Use-case test `application/settings.test.ts`: non-admin refused; default created on
  first read (`activeProvider='hosted'`, policy `off`); invalid policy/value rejected. [LIVE]
- [ ] T03C [app] `LiveSessionsService.receiveSignal`: `verifyInbound` (reuse 028) → dedup-insert
  `LiveProviderSignal` `(source, external_id)` (swallow P2002 → `{accepted, duplicate:true}`) → on
  `participant_joined/left` upsert attendance (resolve participant — INV-5; set `joinedAt`/`leftAt`,
  accumulate `attendedSeconds`), on `recording_ready` create `Recording`; rejected/replayed signals
  `audit.record('live.signal.rejected')`; unresolvable participant logged/rejected, never mis-attributed. [LIVE]
- [ ] T03D [test] Use-case test `application/receive-signal.test.ts`: join then leave accrues
  `attendedSeconds`; replay of same `externalId` is a deduped no-op (INV-4); forged/stale signature
  rejected + never recorded; `recording_ready` creates one `Recording`; unresolvable participant not
  attributed (INV-5). [LIVE]
- [ ] T03E [app] Worker use case `provisionPending(now)`: pick `pending_provider` sessions
  (SKIP-LOCKED batch), retry `provider.createMeeting`, set coordinates + `provisioning='ready'` on
  success, leave pending (bounded) on continued failure; idempotent + retry-safe. [LIVE]
- [ ] T03F [test] Use-case test `application/provision-pending.test.ts`: a pending session becomes ready
  when the provider recovers; concurrent runs don't double-provision (SKIP-LOCKED); persistent failure
  stays pending without losing the session. [LIVE]

## Phase 5 — Infrastructure (adapters)
- [ ] T040 [infra] `PrismaLiveSessionRepository` in `infrastructure/`: create/update session +
  `appendToOutbox` in one tx; idempotent attendance upsert via the unique index (swallow P2002);
  idempotent recording create; raw-SQL `FOR UPDATE SKIP LOCKED` provision-pending picker (the 028
  `deliverDue` shape); all queries tenant-filtered. [LIVE]
- [ ] T041 [test] Integration test `infrastructure/live-sessions.repository.integration.test.ts` against
  local Postgres: session + outbox event persisted in one tx; attendance upsert idempotent; SKIP-LOCKED
  picker returns each pending row to exactly one caller; cross-tenant read returns nothing (INV-1). [LIVE]
- [ ] T042 [infra] `HostedConferencingAdapter` (default `@Injectable` bound to `CONFERENCING_PROVIDER`):
  deterministic network-free stub returning `{ providerMeetingId, joinUrl, hostUrl }` for `createMeeting`,
  plus `updateMeeting`/`endMeeting`/`getRecording` (mirrors 028's stub adapters). [LIVE]
- [ ] T043 [test] Integration/unit test `infrastructure/hosted-conferencing.adapter.test.ts`: stub is
  deterministic and never performs network I/O; `getRecording` returns null until a recording exists. [LIVE]
- [ ] T044 [infra] Inbound verification wiring reusing 028's `verifyInbound` (HMAC over
  `<timestamp>.<body>` + ±300s freshness) in `infrastructure/`, resolving the per-source secret via the
  T002 helper. [LIVE]
- [ ] T045 [test] Integration test `infrastructure/verify-inbound.integration.test.ts`: valid signature
  within freshness accepted; tampered body / stale timestamp / wrong secret rejected (never recorded). [LIVE]

## Phase 6 — Presentation
- [ ] T050 [api] `LiveSessionsController` in `presentation/` under `JwtAuthGuard` (`@CurrentUser()`
  Principal): `POST /v1/courses/:courseId/live-sessions` (201, `Idempotency-Key` required),
  `GET /v1/courses/:courseId/live-sessions` (paginated), `GET /v1/live-sessions/:id`,
  `POST /v1/live-sessions/:id/join`, `PATCH /v1/live-sessions/:id` (`Idempotency-Key`),
  `POST /v1/live-sessions/:id/cancel` (`Idempotency-Key`),
  `GET /v1/live-sessions/:id/attendance`, `GET /v1/live-sessions/:id/attendance/me`,
  `GET /v1/live-sessions/:id/recording`, `GET|PUT /v1/live-sessions/settings`; `class-validator` DTOs;
  typed errors 403/409/422/404; OpenAPI tag `live-sessions`. [LIVE]
- [ ] T051 [test] Contract/e2e test `presentation/live-sessions.controller.e2e.test.ts`: route-level
  authz + status codes (403 non-instructor schedule, 409 window-closed join, 422 past `startAt`, 404
  unknown), `Idempotency-Key` enforced on schedule/reschedule/cancel; learner DTO omits host coordinate. [LIVE]
- [ ] T052 [api] `LiveSignalController` `POST /v1/live-sessions/providers/:source/signals` with **no**
  `JwtAuthGuard` (signature is the auth, 028 pattern), Zod-validated body
  (`{ externalId, eventType, timestamp, signature, data }`), global rate-limit; returns
  `{ accepted: true, duplicate: boolean }`; 401 forged/stale, 422 malformed. [LIVE]
- [ ] T053 [test] Contract/e2e test `presentation/live-signal.controller.e2e.test.ts`: valid signed
  signal accepted; duplicate `{ duplicate: true }`; forged signature 401; malformed body 422 (Zod);
  no JWT required. [LIVE]

## Phase 7 — Wire & cross-module
- [ ] T060 [wire] `LiveSessionsModule` imports `AuthModule`, `EnrollmentsModule` (015), `ConsentModule`
  (009), `AuditModule`, calendar (023) + reminders (033) modules; provides `LiveSessionsService`, binds
  `LIVE_SESSION_REPOSITORY` → `PrismaLiveSessionRepository` and `CONFERENCING_PROVIDER` →
  `HostedConferencingAdapter`; registers both controllers; exports `LiveSessionsService`. [LIVE]
- [ ] T061 [wire] Extend 023 `CalendarService.upcoming` to also query `LiveSession` rows for the actor's
  enrolled courses and emit `CalendarEvent { type: 'live_session', startAt, title, courseId }` merged +
  sorted with `assessment_due`; widen the `CalendarEvent.type` union to include `'live_session'`. [LIVE]
- [ ] T062 [test] Integration test `calendar/live-session-calendar.integration.test.ts`: an upcoming
  session appears on an enrolled learner's `upcoming` in their tz; a non-enrolled actor sees 0; a
  cancelled/rescheduled session reflects immediately (live read, INV-8). [LIVE]
- [ ] T063 [wire] Register the `provisionPending` step in the `apps/worker` scheduler tick (SKIP-LOCKED
  picker), idempotent + retry-safe, alongside existing worker steps. [LIVE]
- [ ] T064 [test] Integration test `apps/worker` for the `provisionPending` tick: a pending session is
  provisioned to ready on a tick once the provider recovers, with no double-provision under concurrency. [LIVE]
- [ ] T065 [wire] Emit the OpenAPI 3.1 doc for the new routes and regenerate `@repo/api-client`. [LIVE]

## Safety invariants (Art. II — must be in `test:invariants:gate`)
- [ ] INV-1 TENANT-ISOLATION: every session/meeting/attendance/recording row carries `tenant_id` and
  every read/write filters by tenant — a foreign-tenant read sees 0 rows (SC-008).
- [ ] INV-2 ENROLLED+OPEN JOIN: a join coordinate is handed out only when `isEnrolled` is true AND
  `joinState==='open'`; non-enrolled and out-of-window callers are refused (SC-002).
- [ ] INV-3 HOST-COORDINATE-NEVER-LEAKS: `hostUrl` / `providerMeetingId` / the provider signing secret
  never appear in a learner DTO, audit metadata, or logs (FR-013).
- [ ] INV-4 PROVIDER-SIGNAL-AT-MOST-ONCE: unique `(source, external_id)`; a replay is a swallowed no-op;
  a signature/freshness-failing signal is rejected and never recorded (FR-007).
- [ ] INV-5 ATTENDANCE-ATTRIBUTED: every `AttendanceRecord` resolves to exactly one `participantId`; an
  unresolvable provider participant is rejected, never mis-attributed (SC-003).
- [ ] INV-6 RECORDING-FAIL-CLOSED-CONSENT (headline, Art. VI): a recording is accessible to/of a
  participant only when `isGranted(tenant, participant, 'live_recording')`; absent consent ⇒ no access,
  minors default non-recorded (SC-007).
- [ ] INV-7 RECORDING-REQUIRES-POLICY+OPT-IN: `recordingEnabled=true` only when org `recordingPolicy=
  optional`; policy `off` forbids recording (FR-008).
- [ ] INV-8 RESCHEDULE/CANCEL-VOID-REMINDERS: reschedule rewrites `ReminderSchedule.fireAt` (no past
  fire) and the live calendar reflects the new `startAt`; cancel voids the pending reminder and drops the
  session from upcoming — 0 fires for the old time (SC-006).
- [ ] INV-9 OWN-ATTENDANCE-ONLY: a learner reads only their own `AttendanceRecord`; the attendance roll
  is host-only (SC-007).
