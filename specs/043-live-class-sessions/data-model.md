# Data Model: Live Class Sessions

**Feature ID:** `043-live-class-sessions`

> New `live-sessions` module owning the synchronous-class concept. All session/meeting/attendance/recording
> rows are tenant-scoped (Art. IV) with tenant-aware indexes; mutable rows default to soft-delete (Art. IX);
> schedule/reschedule/cancel/recording-available/rejected-provider-signal write append-only `AuditRecord`s
> (Art. II/IX). Join window and join-state are **computed on read** (no flip job). Attendance and recordings
> are **derived from verified, de-duplicated provider signals** reusing 028's inbound contract.

## Entities

### LiveSession
A scheduled synchronous class belonging to exactly one course in one organization.

| Field | Type | Notes |
|---|---|---|
| `id` | UUID v7 | primary key |
| `tenantId` | UUID | organization scope (Art. IV); `tenant_id` |
| `courseId` | UUID | the owning course (011); `course_id` |
| `hostId` | UUID | the instructor who scheduled it (course owner); `host_id` |
| `title` | string | required, 1..200 |
| `description` | string? | optional |
| `startAt` | DateTime (UTC) | absolute start instant; rendered in viewer tz (Art. XV); `start_at` |
| `expectedDurationMinutes` | int | expected length; window close = `startAt + duration + postEnd`; `expected_duration_minutes` |
| `state` | string | `scheduled \| live \| ended \| cancelled` (`SessionState` VO) |
| `provisioning` | string | `pending_provider \| ready \| failed` — provider-create status (D3); `provisioning` |
| `recordingEnabled` | boolean | per-session opt-in, only within `OrgRecordingPolicy`; default false; `recording_enabled` |
| `provider` | string | the active provider key at schedule time (e.g. `hosted`); `provider` |
| `providerMeetingId` | string? | provider-side id used to correlate inbound signals; null until ready; `provider_meeting_id` |
| `joinUrl` | string? | learner-facing join coordinate; never the host coordinate; `join_url` |
| `hostUrl` | string? | host/start coordinate — **never** in a learner DTO; `host_url` |
| `createdAt` | DateTime (UTC) | `created_at` |
| `updatedAt` | DateTime (UTC) | `updated_at` |
| `deletedAt` | DateTime? | soft-delete (Art. IX); set on cancel-then-purge paths; `deleted_at` |

### AttendanceRecord
One participant's presence in one session, derived from provider join/leave signals.

| Field | Type | Notes |
|---|---|---|
| `id` | UUID v7 | primary key |
| `tenantId` | UUID | `tenant_id` |
| `sessionId` | UUID | FK → `LiveSession`; `session_id` |
| `participantId` | UUID | the resolved account (attributed); `participant_id` |
| `joinedAt` | DateTime (UTC) | first join; `joined_at` |
| `leftAt` | DateTime? | last leave; `left_at` |
| `attendedSeconds` | int | accumulated presence across join/leave pairs; default 0; `attended_seconds` |
| `updatedAt` | DateTime (UTC) | `updated_at` |

### Recording
The post-session playback reference for a session; at most one current recording per session.

| Field | Type | Notes |
|---|---|---|
| `id` | UUID v7 | primary key |
| `tenantId` | UUID | `tenant_id` |
| `sessionId` | UUID | FK → `LiveSession`; `session_id` |
| `providerAssetId` | string | provider-side recording id; `provider_asset_id` |
| `playbackUrl` | string | provider playback reference (access-gated at read time); `playback_url` |
| `availableAt` | DateTime (UTC) | when the provider reported it ready; `available_at` |
| `createdAt` | DateTime (UTC) | `created_at` |

### OrgConferencingSetting
The one active conferencing provider per organization (single-active per the clarification).

| Field | Type | Notes |
|---|---|---|
| `id` | UUID v7 | primary key |
| `tenantId` | UUID | unique per tenant; `tenant_id` |
| `activeProvider` | string | the selected provider key (default `hosted`); `active_provider` |
| `recordingPolicy` | string | `OrgRecordingPolicy` — `off \| optional` (default `off`); `recording_policy` |
| `preOpenMinutes` | int | join-window pre-open; default 15; `pre_open_minutes` |
| `postEndMinutes` | int | join-window grace after end; default 30; `post_end_minutes` |
| `reminderLeadMinutes` | int | single join-reminder lead; default 15; `reminder_lead_minutes` |
| `updatedAt` | DateTime (UTC) | `updated_at` |

### LiveProviderSignal (inbound dedup ledger)
At-most-once ledger for verified provider signals (mirrors 028's `InboundWebhookEvent`).

| Field | Type | Notes |
|---|---|---|
| `id` | UUID v7 | primary key |
| `tenantId` | UUID? | resolved org if derivable; `tenant_id` |
| `source` | string | provider key (e.g. `hosted`); `source` |
| `externalId` | string | provider event id; `external_id` |
| `eventType` | string | `participant_joined \| participant_left \| recording_ready`; `event_type` |
| `receivedAt` | DateTime (UTC) | `received_at` |

> The reminder for a live session reuses 033's **`ReminderSchedule`** with a new `leadKind = 'live_t15'`
> (see D8). No new reminder table is added by this slice.

## Value objects

- **SessionState** — `scheduled | live | ended | cancelled`. Legal transitions: `scheduled→live`,
  `live→ended`, `scheduled→cancelled`, `live→cancelled` (an in-flight class can be aborted); `ended` and
  `cancelled` are terminal. Reschedule is allowed only from `scheduled`.
- **JoinWindow** — derived: `opensAt = startAt − preOpenMinutes`,
  `closesAt = startAt + expectedDurationMinutes + postEndMinutes` (defaults 15 / 30, org-configurable).
- **JoinState** — pure `joinState(session, now)`: `cancelled` (state cancelled) → `not_ready`
  (provisioning ≠ ready / no joinUrl) → `not_yet_open` (`now < opensAt`) → `open`
  (`opensAt ≤ now ≤ closesAt`) → `closed` (`now > closesAt`). The `joinUrl` is only returned when `open`.
- **OrgRecordingPolicy** — `off | optional`. `off` ⇒ `recordingEnabled` must be false; `optional` ⇒
  instructor may enable per session. Default `off`.
- **ProviderMeeting** — the adapter's `{ providerMeetingId, joinUrl, hostUrl }` result of `createMeeting`.

## Read models

- **SessionView (learner)** — `{ id, courseId, title, startAt, expectedDurationMinutes, state, joinState,
  joinUrl? }` — `joinUrl` present only when `joinState === 'open'`; **never** `hostUrl`/`providerMeetingId`.
- **SessionView (host)** — adds `hostUrl`, `provisioning`, `recordingEnabled`, and the attendance roll.
- **AttendanceRoll (host)** — `{ participantId, joinedAt, leftAt, attendedSeconds }[]` for a session.
- **MyAttendance (learner)** — the caller's own single `AttendanceRecord` for a session (never another's).
- **CalendarEvent (extends 023)** — adds `type: 'live_session'` to the existing union; `dueAt`-equivalent
  field carries `startAt`; surfaced by `CalendarService.upcoming` alongside `assessment_due` items.

## Invariants

- **INV-1 (one tenant per session, Art. II/IV):** every session/meeting/attendance/recording row carries
  `tenant_id`; every read/write filters by tenant — no cross-org path (SC-008). Invariant-tested.
- **INV-2 (join requires enrolled + open):** a learner receives a join coordinate only when
  `EnrollmentsService.isEnrolled(tenant, learner, courseId)` is true AND `joinState === 'open'`; everyone
  else is refused (FR-004/FR-005, SC-002). Invariant-tested (enrolled-only refusal).
- **INV-3 (host coordinate never leaks):** `hostUrl` / `providerMeetingId` / the provider signing secret
  never appear in a learner-facing DTO, audit metadata, or logs (FR-013).
- **INV-4 (provider signal at-most-once, FR-007):** unique `(tenant_id, source, external_id)` on
  `LiveProviderSignal`; a duplicate insert raises P2002 and is a swallowed no-op — each signal acts once.
  A signal whose signature/freshness fails `verifyInbound` is rejected and never recorded (FR-007/FR-014).
- **INV-5 (attendance attributed, FR-006):** every `AttendanceRecord` resolves to exactly one
  `participantId`; an unresolvable provider participant is logged/rejected, never attributed to the wrong
  person (SC-003).
- **INV-6 (recording fail-closed consent, Art. VI, FR-008):** a recording is made accessible to/of a
  participant only when `ConsentService.isGranted(tenant, participant, 'live_recording')` is true;
  absent consent ⇒ no access and no retention for that participant; minors default to non-recorded
  (SC-007). Invariant-tested. **Headline invariant.**
- **INV-7 (recording requires policy + opt-in):** `recordingEnabled = true` is only permitted when the
  org `recordingPolicy = optional`; with policy `off`, no session may record (FR-008).
- **INV-8 (reschedule/cancel cancel pending reminders, FR-011/FR-012):** rescheduling rewrites the
  `ReminderSchedule.fireAt` (no past-dated fire) and the live calendar reflects the new `startAt`;
  cancelling voids the pending reminder and removes the session from upcoming calendars — 0 fires for the
  old time (SC-006).
- **INV-9 (own-attendance only, FR-015):** a learner reads only their own `AttendanceRecord`; the
  attendance roll is host-only (SC-007).

## Domain events

- **Emitted** (via the 003 transactional outbox, `appendToOutbox`, single-owner, in the write tx):
  - `LiveSessionScheduled` — `{ sessionId, courseId, startAt }` (no PII; no host coordinates).
  - `LiveSessionRescheduled` — `{ sessionId, courseId, oldStartAt, newStartAt }`.
  - `LiveSessionCancelled` — `{ sessionId, courseId }`.
  Consumed downstream by notifications (033) to tell affected learners of the change (FR-011/FR-012).
- **Consumed:** none from the outbox. Provider participant/recording signals arrive via the signed
  **inbound** path (028 pattern), not the outbox.
- *(No attendance/recording outbox events this release — D12; the calendar reads live and reminders are
  written inline at schedule time.)*

## Prisma models

```prisma
/// 043 — a scheduled synchronous class on one course. Owns provider coordinates + lifecycle.
model LiveSession {
  id                      String    @id @default(uuid(7)) @db.Uuid
  tenantId                String    @map("tenant_id") @db.Uuid
  courseId                String    @map("course_id") @db.Uuid
  hostId                  String    @map("host_id") @db.Uuid
  title                   String
  description             String?
  startAt                 DateTime  @map("start_at")
  expectedDurationMinutes Int       @map("expected_duration_minutes")
  state                   String    @default("scheduled")
  provisioning            String    @default("pending_provider")
  recordingEnabled        Boolean   @default(false) @map("recording_enabled")
  provider                String
  providerMeetingId       String?   @map("provider_meeting_id")
  joinUrl                 String?   @map("join_url")
  hostUrl                 String?   @map("host_url")
  createdAt               DateTime  @default(now()) @map("created_at")
  updatedAt               DateTime  @updatedAt @map("updated_at")
  deletedAt               DateTime? @map("deleted_at")
  attendance              AttendanceRecord[]
  recordings              Recording[]

  @@index([tenantId, courseId, startAt])
  @@index([tenantId, providerMeetingId])
  @@index([tenantId, state, startAt])
  @@map("live_session")
}

/// 043 — one participant's presence in one session; derived from provider signals.
model AttendanceRecord {
  id              String      @id @default(uuid(7)) @db.Uuid
  tenantId        String      @map("tenant_id") @db.Uuid
  sessionId       String      @map("session_id") @db.Uuid
  participantId   String      @map("participant_id") @db.Uuid
  joinedAt        DateTime    @map("joined_at")
  leftAt          DateTime?   @map("left_at")
  attendedSeconds Int         @default(0) @map("attended_seconds")
  updatedAt       DateTime    @updatedAt @map("updated_at")
  session         LiveSession @relation(fields: [sessionId], references: [id])

  @@unique([tenantId, sessionId, participantId])
  @@index([tenantId, sessionId])
  @@map("attendance_record")
}

/// 043 — post-session playback reference; created on the recording-ready signal.
model Recording {
  id             String      @id @default(uuid(7)) @db.Uuid
  tenantId       String      @map("tenant_id") @db.Uuid
  sessionId      String      @map("session_id") @db.Uuid
  providerAssetId String     @map("provider_asset_id")
  playbackUrl    String      @map("playback_url")
  availableAt    DateTime    @map("available_at")
  createdAt      DateTime    @default(now()) @map("created_at")
  session        LiveSession @relation(fields: [sessionId], references: [id])

  @@unique([tenantId, sessionId, providerAssetId])
  @@index([tenantId, sessionId])
  @@map("recording")
}

/// 043 — the single active conferencing provider + recording policy + window/reminder config per org.
model OrgConferencingSetting {
  id                  String   @id @default(uuid(7)) @db.Uuid
  tenantId            String   @map("tenant_id") @db.Uuid
  activeProvider      String   @default("hosted") @map("active_provider")
  recordingPolicy     String   @default("off") @map("recording_policy")
  preOpenMinutes      Int      @default(15) @map("pre_open_minutes")
  postEndMinutes      Int      @default(30) @map("post_end_minutes")
  reminderLeadMinutes Int      @default(15) @map("reminder_lead_minutes")
  updatedAt           DateTime @updatedAt @map("updated_at")

  @@unique([tenantId])
  @@map("org_conferencing_setting")
}

/// 043 — at-most-once dedup ledger for verified inbound provider signals (mirrors 028).
model LiveProviderSignal {
  id         String   @id @default(uuid(7)) @db.Uuid
  tenantId   String?  @map("tenant_id") @db.Uuid
  source     String
  externalId String   @map("external_id")
  eventType  String   @map("event_type")
  receivedAt DateTime @default(now()) @map("received_at")

  @@unique([source, externalId])
  @@index([tenantId, eventType])
  @@map("live_provider_signal")
}
```

## Indexes

- `LiveSession (tenant_id, course_id, start_at)` — the calendar/course read of upcoming sessions for the
  actor's enrolled courses (the 023 `courseId IN (...)` filter pattern).
- `LiveSession (tenant_id, provider_meeting_id)` — correlate an inbound provider signal back to its session.
- `LiveSession (tenant_id, state, start_at)` — the worker scans (provision-pending, lifecycle sweeps).
- `AttendanceRecord (tenant_id, session_id, participant_id)` unique — idempotent attendance upsert + the
  per-participant attribution (INV-5); `(tenant_id, session_id)` powers the host attendance roll.
- `Recording (tenant_id, session_id, provider_asset_id)` unique — idempotent recording-ready handling.
- `OrgConferencingSetting (tenant_id)` unique — one active provider per org.
- `LiveProviderSignal (source, external_id)` unique — at-most-once inbound (INV-4, as 028).

## Migration notes

- One Prisma migration adds the six tables above. Seed a default `OrgConferencingSetting`
  (`activeProvider='hosted'`, `recordingPolicy='off'`) per org on first use (lazy upsert is acceptable).
- **023 calendar extension (no new table):** `CalendarEvent.type` union widens to include
  `'live_session'`; `CalendarService.upcoming` adds a `LiveSession` query — no migration in 023.
- **033 reminder reuse:** `ReminderSchedule.leadKind` gains a `'live_t15'` value (no schema change if
  `leadKind` is a string). Generalizing its source column from `assessmentId` to `(sourceType, sourceId)`
  is a carried follow-up; until then a live-session reminder stores the `sessionId` in the source column
  with `leadKind='live_t15'`.
- **Append-only (Art. II/IX):** session schedule/reschedule/cancel, recording-available, and
  rejected/replayed provider-signal events write `AuditRecord`s through the existing shared audit table /
  `prisma/migrations-extra/append_only.sql` trigger set — no new audit table.
- **Consent purpose:** register a new `live_recording` purpose in the 009 purpose catalogue so
  `ConsentService.isGranted(tenant, participant, 'live_recording')` resolves (false-on-absent gives the
  fail-closed default).
