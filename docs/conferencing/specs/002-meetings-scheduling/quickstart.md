# Quickstart: Meeting Creation & Scheduling (002)

Validation guide — proves the feature end-to-end on a dev machine. Contracts:
[contracts/](./contracts/README.md) · Data model: [data-model.md](./data-model.md) · Research:
[research.md](./research.md). Assumes feature 001 is set up (accounts, orgs, roles, guest model).

## Prerequisites

- Node ≥ 24, pnpm 11 (`corepack enable`), Docker (Postgres 17).
- Dev database container (port 5434):
  ```powershell
  docker start videomeet-pg  # or, first time:
  docker run -d --name videomeet-pg -p 5434:5432 -e POSTGRES_USER=videomeet -e POSTGRES_PASSWORD=videomeet -e POSTGRES_DB=videomeet postgres:17
  ```
- Env (`apps/api/.env`, see `.env.example` additions from this feature): the feature-001 vars plus
  the new scheduling knobs (all have safe defaults — set only to override):
  `MEETINGS_MATERIALIZE_HORIZON_DAYS=90`, `JOIN_WINDOW_OPEN_MIN=15`, `JOIN_GRACE_MIN=15`,
  `REMINDER_OFFSETS_MIN=1440,10`. No SFU/email/SMS/billing/calendar credentials are needed — those
  are behind ports/stubs (no live calls).

## Setup

```powershell
pnpm install
pnpm --filter @repo/database migrate:dev -- --name meetings_scheduling   # additive migration
pnpm --filter @repo/api start:dev    # API on :3000, Swagger UI at /docs
# separate terminals as needed:
pnpm --filter @repo/web dev          # practitioner scheduler + participant join
pnpm --filter @repo/admin dev        # org-wide meeting + delegation administration
```

After any API change, regenerate the client before touching frontends (Article XI/XIX):

```powershell
pnpm --filter @repo/api-client generate
```

A reusable host access token is obtained via the feature-001 flow (sign up → verify → sign in →
create org → the creator is OWNER; or invite a HOST and sign in as them). Capture `<AT>` (access
token) and `<ORG>` (organization id) from those responses. The examples below use a HOST/OWNER actor.

## Scenario walkthroughs (map to spec user stories)

### US2 — Instant & scheduled meeting (P1, build first)

```powershell
# Instant meeting — active immediately, host + participant links issued (FR-001)
curl -s -X POST localhost:3000/orgs/<ORG>/meetings -H "authorization: Bearer <AT>" -H "content-type: application/json" -d '{"type":"INSTANT","title":"Quick consult","durationMinutes":30}'

# Scheduled meeting — future start, stored as UTC + timezone (FR-002)
curl -s -X POST localhost:3000/orgs/<ORG>/meetings -H "authorization: Bearer <AT>" -H "content-type: application/json" -d '{"type":"SCHEDULED","title":"Intake","startsAt":"2026-06-20T10:30:00Z","durationMinutes":50,"timezone":"Asia/Kolkata"}'
```

Expected: 201 with `meeting`, `occurrences` (one), `joinLinks` (host + participant), `conflicts: []`.
INSTANT meeting `status: "STARTED"`. A past `startsAt` → `400 MEETING_START_IN_PAST`; a non-positive
`durationMinutes` → `400 INVALID_DURATION`.

### US3 — Participant joins from a simple link without an account (P1)

```powershell
# Capture the participant link URL's token from the create response (joinLinks[].url ?token=...)
# 1. Resolve the token (drives the join screen state) — public, no auth
curl -s -X POST localhost:3000/join/resolve -H "content-type: application/json" -d '{"token":"<PARTICIPANT_TOKEN>"}'

# 2. Join with display name ONLY (no account/password/email) — public (FR-022, Article III)
curl -s -X POST localhost:3000/join/participant -H "content-type: application/json" -d '{"token":"<PARTICIPANT_TOKEN>","displayName":"Asha"}'
```

Expected: resolve returns `joinState` (`OPEN` within window) + `startsAt`/`timezone`; participant join
returns a `guest` + `guestToken` (reuses the 001 guest identity). Before the window → `409
MEETING_NOT_STARTED`; after end+grace → `409 MEETING_ENDED`; a participant token used on `/join/host`
or for another meeting → `403` (`PERMISSION_DENIED`/`LINK_SCOPE_MISMATCH`) — proves privilege
separation + scoping (SC-005).

### US1 — Recurring weekly series with DST + single-vs-series edit (P1)

```powershell
# Weekly on Tuesdays 16:00 Asia/Kolkata, 50 min, 8 occurrences (FR-003/FR-011)
curl -s -X POST localhost:3000/orgs/<ORG>/meetings -H "authorization: Bearer <AT>" -H "content-type: application/json" -d '{"type":"RECURRING","title":"Weekly therapy","durationMinutes":50,"timezone":"Asia/Kolkata","firstStartLocal":"2026-06-16T16:00","recurrence":{"freq":"WEEKLY","interval":1,"byWeekday":[1],"count":8}}'

# List occurrences — confirm 8 on consecutive Tuesdays, each UTC startsAt + timezone (US1-AS1)
curl -s localhost:3000/orgs/<ORG>/meetings/<MID>/occurrences -H "authorization: Bearer <AT>"

# Move ONE occurrence to Wednesday 17:00 — only that occurrence changes (FR-013, US1-AS3)
curl -s -X PATCH localhost:3000/orgs/<ORG>/meetings/<MID>/occurrences/<OID> -H "authorization: Bearer <AT>" -H "content-type: application/json" -d '{"startsAt":"2026-06-17T11:30:00Z"}'

# Edit the SERIES time to 15:00 — future non-overridden occurrences adopt it; the override is kept (FR-015, US1-AS4)
curl -s -X PATCH localhost:3000/orgs/<ORG>/meetings/<MID>/series -H "authorization: Bearer <AT>" -H "content-type: application/json" -d '{"firstStartLocal":"2026-06-16T15:00"}'

# Skip one occurrence (FR-014); cancel the whole series (FR-016, US1-AS5/AS6)
curl -s -X POST localhost:3000/orgs/<ORG>/meetings/<MID>/occurrences/<OID>/skip -H "authorization: Bearer <AT>"
curl -s -X POST localhost:3000/orgs/<ORG>/meetings/<MID>/series/cancel -H "authorization: Bearer <AT>"
```

DST check (SC-003): create a series spanning a DST boundary in a DST-observing display zone (e.g.
`America/New_York`) and confirm each occurrence's wall-clock local time is preserved while the UTC
instant shifts by the offset change — no occurrence drifts by an hour. Series cancel: future
occurrences `CANCELLED` with links invalidated, past occurrences retained.

### US4 — Cancel/reschedule invalidates links & is audited (P2)

```powershell
# Cancel a meeting — all join links invalidated immediately (FR-023, SC-006)
curl -s -X POST localhost:3000/orgs/<ORG>/meetings/<MID>/cancel -H "authorization: Bearer <AT>"
# Re-resolve a previously valid link → 403 JOIN_LINK_REVOKED / 409 MEETING_CANCELLED (US4-AS2)
curl -s -X POST localhost:3000/join/resolve -H "content-type: application/json" -d '{"token":"<OLD_TOKEN>"}'
# Confirm the audit trail (feature-001 audit read API) shows meeting.cancelled + joinlink.revoked
curl -s "localhost:3000/orgs/<ORG>/audit-events?action=meeting.cancelled" -H "authorization: Bearer <AT>"
```

Editing/rescheduling a cancelled or ended meeting → `409 INVALID_MEETING_STATE` with no change
(US4-AS5).

### US5 — Create from a vertical template (P2)

With no template (default): a meeting uses the org's plain defaults and `templateId: null`. With a
`templateId`, the resolved defaults are snapshotted into `appliedTemplateConfig` and any
`requiredSteps` are recorded on the meeting (FR-029/FR-030/FR-031). Tonight the `MeetingTemplatePort`
default adapter returns plain org defaults (feature 011 supplies the real catalog); verify a
template-created meeting records the reference + resolved values and that required steps are present,
not skipped.

### US6 — Calendar export (P3)

```powershell
# .ics for a scheduled meeting / a recurring series (FR-032/FR-033)
curl -s "localhost:3000/orgs/<ORG>/meetings/<MID>/calendar.ics?role=PARTICIPANT" -H "authorization: Bearer <AT>"
```

Expected: `Content-Type: text/calendar`; a `VEVENT` (or `RRULE` + `EXDATE` + override `VEVENT`s for a
series) with title, UTC `DTSTART`/`DTEND`, duration, and a role-appropriate join URL. A cancelled
meeting exports as `STATUS:CANCELLED` (never an active event). Import into a calendar app and confirm
it renders in the importer's local zone (SC-010).

### US7 — Reminder schedule fires server-side, exactly once (P3)

```powershell
# Read the reminder schedule for a scheduled meeting (default 24h + 10m) (FR-035)
curl -s localhost:3000/orgs/<ORG>/meetings/<MID>/reminders -H "authorization: Bearer <AT>"
```

Test-harness validation (SC-009): advance the server clock (or insert a due `PENDING` row) and run
the `ReminderSweeper` tick twice — confirm exactly one `reminder.fired` audit event +
`NotificationPort.reminderDue` call per reminder/occurrence (idempotent). Cancel the meeting before a
reminder fires → its reminders are `CANCELLED` and never fire. A reminder configured already-past is
inserted `SKIPPED`, not fired retroactively.

### US8 — Assistant schedules on behalf of a practitioner (P3)

```powershell
# Grant an Assistant delegation for a host (Owner/Admin actor; privileged → MFA-gated) (FR-027)
curl -s -X POST localhost:3000/orgs/<ORG>/delegations -H "authorization: Bearer <ADMIN_AT>" -H "content-type: application/json" -d '{"hostAccountId":"<HOST>","assistantAccountId":"<ASSISTANT>"}'

# Assistant creates a meeting FOR the host (meeting.host = host, audit actor = assistant) (US8-AS1)
curl -s -X POST localhost:3000/orgs/<ORG>/meetings -H "authorization: Bearer <ASSISTANT_AT>" -H "content-type: application/json" -d '{"type":"SCHEDULED","hostAccountId":"<HOST>","title":"Booked by coordinator","startsAt":"2026-06-22T09:00:00Z","durationMinutes":50,"timezone":"Asia/Kolkata"}'
```

Expected: with delegation → 201, `meeting.hostAccountId == <HOST>`, `createdByAccountId == <ASSISTANT>`,
`meeting.created` audit actor is the Assistant. Without delegation → `403 DELEGATION_REQUIRED` (audited).
A Participant or Auditor attempting any create/edit/cancel → `403`; an Auditor write attempt is denied
**and recorded** (SC-011).

## Automated validation (the gate)

From the repo root — all must be green before the stage reports success:

```powershell
pnpm -r typecheck
pnpm -r lint
pnpm -r test
pnpm -r build
```

Targeted suites for this feature (Vitest, `apps/api/test/`):

```powershell
pnpm --filter @repo/api test -- us2-instant-scheduled us1-recurrence-dst single-vs-series-edit `
  join-link-scope-privilege cancel-invalidates-links meeting-tenant-isolation `
  reminder-idempotency ics-export role-delegation-matrix plan-limit-seam meeting-audit-completeness
```

These map directly to SC-001…SC-012: instant/scheduled creation timing, DST correctness (SC-003),
single-vs-series edit (SC-004), join-link privilege/scope (SC-005), cancellation invalidation
(SC-006), audit completeness under concurrency (SC-007), zero cross-org exposure across
list/lookup/export/join (SC-008), reminder exactly-once (SC-009), `.ics` import fidelity (SC-010),
role/delegation matrix incl. auditor write attempts (SC-011), and the plan-limit seam permissive
default + configured-limit refusal (SC-012).
