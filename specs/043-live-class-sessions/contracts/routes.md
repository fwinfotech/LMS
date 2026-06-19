# Contracts: Live Class Sessions — REST routes

**Feature ID:** `043-live-class-sessions`

All routes are versioned under `/v1`, require a valid access token (`JwtAuthGuard`), and derive the
organization and acting account from the authenticated `Principal`. OpenAPI tag: `live-sessions`. The one
exception is the public inbound provider-signal route (auth IS the signature, exactly as 028's inbound
webhook). Typed errors follow Art. X: `403` consent/authz, `409` invalid-state, `422` validation, `404`
not-found, `401` unauthenticated. `@repo/api-client` is regenerated after the OpenAPI emit.

## Schedule a live session (instructor)

```
POST /v1/courses/{courseId}/live-sessions
```

Creates a session on the course, attempts the provider `createMeeting`, and writes one
`ReminderSchedule` per enrolled learner (`leadKind='live_t15'`). If the provider is momentarily down the
session is persisted `provisioning='pending_provider'` (a worker step retries — FR-002), still returning
`201`.

- **Auth:** course owner / authorized instructor (`PolicyService.canManageResource` over `course.ownerId`).
- **Headers:** `Idempotency-Key` **required** (non-idempotent POST, Art. X).
- **Request body:** `{ title: string, description?: string, startAt: ISO-8601 UTC, expectedDurationMinutes: int, recordingEnabled?: boolean }`.
- **Success:** `201 Created` with the **host** `SessionView` (`id, courseId, title, startAt,
  expectedDurationMinutes, state, provisioning, recordingEnabled, joinUrl?, hostUrl?`).
- **Errors:**
  - `403 Forbidden` — not an authorized instructor of the course (`SessionForbiddenError`).
  - `409 Conflict` — `recordingEnabled=true` while org `recordingPolicy='off'` (`RecordingNotPermittedError`).
  - `422 Unprocessable` — `startAt` in the past / duration ≤ 0 / missing title (`ValidationPipe`).

## List sessions of a course

```
GET /v1/courses/{courseId}/live-sessions?status=upcoming&page=&pageSize=
```

Lists the course's sessions visible to the caller (enrolled learner or host). Learner rows are the
learner `SessionView` (no host coordinates); the host sees host views. Paginated/sorted by `startAt`.

- **Auth:** enrolled learner (`EnrollmentsService.isEnrolled`) or course instructor.
- **Success:** `200 OK` with `{ items: SessionView[], page, pageSize, total }`.
- **Errors:** `403` — neither enrolled nor instructor.

## Get a session

```
GET /v1/live-sessions/{sessionId}
```

Returns the caller-appropriate `SessionView`, including the computed `joinState`
(`not_yet_open | open | closed | not_ready | cancelled`). The `joinUrl` is present **only** when
`joinState === 'open'`.

- **Auth:** enrolled learner or instructor of the session's course.
- **Success:** `200 OK` with `SessionView`.
- **Errors:** `403` — not entitled; `404` — unknown/soft-deleted session.

## Get the join coordinate (learner)

```
POST /v1/live-sessions/{sessionId}/join
```

Returns the learner-facing `joinUrl` for the session, only when the learner is enrolled and the window is
open. Recorded as a domain action (not pure GET) so an audit/observability hook can note the join attempt.

- **Auth:** enrolled learner (or instructor → returns `hostUrl`).
- **Headers:** `Idempotency-Key` recommended (re-issuing the same coordinate is naturally idempotent).
- **Success:** `200 OK` with `{ joinUrl }` (host gets `{ hostUrl }`).
- **Errors:**
  - `403 Forbidden` — not enrolled / blocked (`SessionForbiddenError`).
  - `409 Conflict` — window not open (`joinState` is `not_yet_open` / `closed` / `not_ready`) or the
    session is `cancelled` (`JoinWindowClosedError`); the body carries `joinState` and `opensAt`.

## Reschedule a session (instructor)

```
PATCH /v1/live-sessions/{sessionId}
```

Moves the session to a new `startAt` (and optionally duration). Updates the provider meeting, rewrites the
pending `ReminderSchedule.fireAt` (no past-dated fire), emits `LiveSessionRescheduled`, and the live
calendar reflects the new time. Only from `state='scheduled'`.

- **Auth:** course instructor. **Headers:** `Idempotency-Key` required.
- **Request body:** `{ startAt: ISO-8601 UTC, expectedDurationMinutes?: int }`.
- **Success:** `200 OK` with the host `SessionView`.
- **Errors:** `403` not instructor; `409` session not in `scheduled` (`InvalidSessionStateError`);
  `422` past `startAt`.

## Cancel a session (instructor)

```
POST /v1/live-sessions/{sessionId}/cancel
```

Transitions to `cancelled`, voids the pending reminder, removes the session from upcoming calendars,
emits `LiveSessionCancelled`, writes audit. Idempotent on an already-cancelled session.

- **Auth:** course instructor. **Headers:** `Idempotency-Key` required.
- **Success:** `200 OK` `{ id, state: 'cancelled' }`.
- **Errors:** `403` not instructor; `404` unknown session.

## Attendance roll (instructor)

```
GET /v1/live-sessions/{sessionId}/attendance
```

Returns the host attendance roll for a completed/in-progress session.

- **Auth:** course instructor only.
- **Success:** `200 OK` with `AttendanceRoll` (`{ participantId, joinedAt, leftAt, attendedSeconds }[]`).
- **Errors:** `403` — a learner is refused (a learner may only read their own — see next route).

## My attendance (learner)

```
GET /v1/live-sessions/{sessionId}/attendance/me
```

Returns the caller's own attendance for the session (never another participant's — FR-015).

- **Auth:** enrolled learner.
- **Success:** `200 OK` with `MyAttendance` (or `{ attended: false }` if no record).
- **Errors:** `403` — not enrolled.

## Get the recording (enrolled audience)

```
GET /v1/live-sessions/{sessionId}/recording
```

Returns the recording playback reference once available, scoped to the same audience that could join and
**gated on recording consent** (FR-008, INV-6) — fail-closed.

- **Auth:** enrolled learner or instructor.
- **Success:** `200 OK` `{ available: true, playbackUrl }` — or `{ available: false }` when none/not ready.
- **Errors:**
  - `403 Forbidden` — not entitled, OR recording consent absent for this participant
    (`RecordingConsentRequiredError`, machine code distinguishes consent vs. enrollment).

## Org conferencing setting (admin)

```
GET  /v1/live-sessions/settings
PUT  /v1/live-sessions/settings
```

Reads/updates the org's active provider, recording policy, join-window bounds, and reminder lead.

- **Auth:** org admin (`PolicyService.canManageMembers`).
- **PUT body:** `{ activeProvider?, recordingPolicy?: 'off'|'optional', preOpenMinutes?, postEndMinutes?, reminderLeadMinutes? }`.
- **Success:** `200 OK` with the setting. **Errors:** `403` non-admin; `422` invalid policy/value.

## Inbound provider signal (public — signature is the auth)

```
POST /v1/live-sessions/providers/{source}/signals
```

Receives participant-join/leave and recording-ready signals. **No `JwtAuthGuard`** — authenticated by the
HMAC signature over `<timestamp>.<body>` plus the ±300s freshness window and de-duplicated on
`(source, externalId)`, exactly as 028's `POST /v1/webhooks/inbound/:source`. Payload validated with
**Zod** at the boundary (Art. XVIII). A duplicate is an accepted no-op (`{ accepted: true, duplicate: true }`).

- **Auth:** signature (provider secret `LIVE_PROVIDER_SECRET_<SOURCE>`); global rate-limit applies.
- **Request body (validated):** `{ externalId, eventType: 'participant_joined'|'participant_left'|'recording_ready', timestamp, signature, data }`.
- **Success:** `200 OK` `{ accepted: true, duplicate: boolean }`.
- **Errors:** `401 Unauthorized` — forged/stale signature (`UnauthorizedError`); `422` — malformed body.

## Internal ports / events / config (non-HTTP)

- **`ConferencingProviderPort`** (`Symbol('CONFERENCING_PROVIDER')`) — `createMeeting(input) →
  { providerMeetingId, joinUrl, hostUrl }`, `updateMeeting(id, { startAt, durationMinutes })`,
  `endMeeting(id)`, `getRecording(id) → { providerAssetId, playbackUrl } | null`. Default
  `HostedConferencingAdapter` (deterministic stub, network-free for tests — mirrors 028's stub adapters).
- **`verifyInbound` (reused from 028 `domain/signature.ts`)** — HMAC + freshness verification for inbound
  signals.
- **Emitted outbox events:** `LiveSessionScheduled`, `LiveSessionRescheduled`, `LiveSessionCancelled`
  (via `appendToOutbox`, single-owner; consumed by notifications 033).
- **Reused ports:** `EnrollmentsService.isEnrolled` (015), `PolicyService.canManageResource` /
  `canManageMembers` (auth), `ConsentService.isGranted` (009), `AuditRecordPort.record` (audit),
  `NotificationsService.notify` indirectly via the 033 outbox subscriber.
- **Config:** `LIVE_PROVIDER_SECRET_<SOURCE>` (inbound signing secret per source); org window/policy in
  `OrgConferencingSetting`.

## Deferred (not in this release)

A real Zoom/Meet/BBB/self-hosted adapter (the shipped default is a stub), a live real-time presence
stream for instructors, post-session attendance CSV export, and recording media re-hosting / crypto-shred
erasure beyond access-gating. (inferred)
