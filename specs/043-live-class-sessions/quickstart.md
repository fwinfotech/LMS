# Quickstart: Live Class Sessions

**Feature ID:** `043-live-class-sessions`

Demonstrates the slice end-to-end: schedule a live class, watch the join window open, join as an enrolled
learner (and refuse a non-enrolled one), accrue attendance from signed provider signals (with replay
dedup), prove recording fail-closed consent, reschedule/cancel, and confirm tenant isolation.

## Prerequisites
- A running `apps/api` (and the `apps/worker` step) against local Postgres (see the
  run-full-stack-locally memory).
- A published course (011) with an instructor (course `ownerId`) and at least one enrolled learner (015).
- An org `OrgConferencingSetting` (auto-seeded on first use: `activeProvider='hosted'`,
  `recordingPolicy='off'`). For the recording demo, set `recordingPolicy='optional'` via the settings PUT.
- `LIVE_PROVIDER_SECRET_HOSTED` set in the API/worker env (the inbound-signal signing secret).

## Run the tests for this slice
```bash
# from the repo root
pnpm --filter @repo/api test -- live-sessions
# or run the whole gate
pnpm gate
```
The integration suite (`apps/api/src/modules/live-sessions/live-sessions.integration.test.ts`) and the
invariant suite (`live-sessions.invariant.test.ts`) run against `TEST_DATABASE_URL` and are skipped when
no test DB is configured (`describe.skipIf(!hasTestDb)`).

## Demo over HTTP
Authenticate as the instructor (obtain an access token via `/v1/auth/login`); set `Authorization` as
usual. Repeat for the enrolled learner where noted.

1. Schedule a session (instructor) — returns the host view, provider coordinates provisioned:
   ```
   POST /v1/courses/{courseId}/live-sessions
   Idempotency-Key: <uuid>
   { "title": "Algebra live", "startAt": "2026-06-21T10:00:00Z", "expectedDurationMinutes": 60 }
   → 201 { "id": "...", "state": "scheduled", "provisioning": "ready", "hostUrl": "...", "joinUrl": "..." }
   ```
   (If the provider stub is forced to fail, the session returns `provisioning: "pending_provider"` and the
   worker `provisionPending` step fills the coordinates on its next tick — FR-002.)

2. Read the session before the window opens (learner) — join entry point not-yet-open:
   ```
   GET /v1/live-sessions/{id}            (as the enrolled learner)
   → 200 { ..., "joinState": "not_yet_open" }   # no joinUrl yet; opensAt = startAt − 15m
   ```

3. Within the window, get the join coordinate (learner):
   ```
   POST /v1/live-sessions/{id}/join
   → 200 { "joinUrl": "..." }            # only when joinState === "open"
   ```

4. Attendance from a signed provider signal — post a `participant_joined`, then `participant_left`:
   ```
   POST /v1/live-sessions/providers/hosted/signals       (NO auth header — signature is the auth)
   { "externalId": "evt-1", "eventType": "participant_joined", "timestamp": <epoch>, "signature": "<hmac>", "data": { "meetingId": "...", "participant": "<learnerId>", "at": "..." } }
   → 200 { "accepted": true, "duplicate": false }
   ```
   Re-post the same `externalId` (replay) → `200 { "accepted": true, "duplicate": true }` — no second
   attendance mutation (INV-4). After a `participant_left`, the host roll shows accrued time:
   ```
   GET /v1/live-sessions/{id}/attendance     (instructor)
   → 200 [ { "participantId": "<learnerId>", "joinedAt": "...", "leftAt": "...", "attendedSeconds": 3300 } ]
   ```
   The learner sees only their own:
   ```
   GET /v1/live-sessions/{id}/attendance/me  (learner)  → 200 { "attended": true, "attendedSeconds": 3300 }
   ```

5. Recording fail-closed consent (with `recordingPolicy='optional'` and the session `recordingEnabled`):
   - Post a `recording_ready` signal → a `Recording` row is created.
   - Learner **without** `live_recording` consent:
     ```
     GET /v1/live-sessions/{id}/recording  → 403 (RecordingConsentRequiredError)   # fail-closed (INV-6)
     ```
   - After the learner records `live_recording` consent (009):
     ```
     GET /v1/live-sessions/{id}/recording  → 200 { "available": true, "playbackUrl": "..." }
     ```

6. Reschedule, then cancel (instructor):
   ```
   PATCH /v1/live-sessions/{id}   Idempotency-Key: <uuid>   { "startAt": "2026-06-21T12:00:00Z" }
   → 200 { ..., "startAt": "2026-06-21T12:00:00Z" }   # calendar + pending reminder fireAt rewritten; 0 fires for the old time
   POST  /v1/live-sessions/{id}/cancel   Idempotency-Key: <uuid>
   → 200 { "id": "...", "state": "cancelled" }         # no longer upcoming; reminder voided
   ```

7. Calendar surfacing — the session appears alongside assessment deadlines, in the viewer's tz:
   ```
   GET /v1/calendar                       (as the enrolled learner)
   → 200 [ { "type": "live_session", "title": "Algebra live", "dueAt": "2026-06-21T12:00:00Z", "courseId": "..." }, ... ]
   ```

## Negative paths
- Non-enrolled learner calls `POST /join` → `403` (`SessionForbiddenError`).
- `POST /join` before open / after close / while cancelled → `409` (`JoinWindowClosedError`, body carries
  `joinState` + `opensAt`).
- `recordingEnabled=true` while org `recordingPolicy='off'` → `409` (`RecordingNotPermittedError`).
- A forged or stale provider signal → `401` (`UnauthorizedError`); never recorded.
- A learner calling the host attendance roll → `403`.

## Cross-module / tenant-isolation checks
- A read of any session/attendance/recording under a different organization returns 0 / 404 (INV-1, SC-008).
- After scheduling, the 033 outbox subscriber turns `LiveSessionRescheduled`/`LiveSessionCancelled` into
  learner notifications (FR-011/FR-012); the 023 calendar reflects the live session live (no projection lag).
