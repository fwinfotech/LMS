# Contract: Meetings

Conventions & codes: [README.md](./README.md). Design: research R1/R2/R4/R5/R10/R11. All member
endpoints are `@OrgScoped()` under `/orgs/:orgId`. HOST sees only own meetings (query-level filter,
R5); Owner/Admin see org-wide; Auditor read-only.

---

## POST /orgs/:orgId/meetings

Create a meeting. Permission: `meeting:create` (held by Owner, Admin, Host, **and** Assistant —
the role-only guard requires this single permission). An Assistant additionally holds
`meeting:schedule:delegated` as the marker that it may act for a host **only** via a live delegation:
when an Assistant sets `hostAccountId`, the MeetingsService requires a live delegation for
`(hostAccountId, assistant)` and otherwise denies with 403 `DELEGATION_REQUIRED` (service-layer check,
not a guard concern — see [delegations.md](./delegations.md) Enforcement and research R5).

**Request** (discriminated by `type`):

```jsonc
// INSTANT — joinable immediately (FR-001)
{ "type": "INSTANT", "title": "Quick consult", "durationMinutes": 30,
  "timezone": "Asia/Kolkata",            // optional; defaults to org.defaultTimezone (FR-010)
  "templateId": null }                   // optional template reference (R10/C8)

// SCHEDULED — one-off future meeting (FR-002)
{ "type": "SCHEDULED", "title": "Intake", "startsAt": "2026-06-20T10:30:00Z",
  "durationMinutes": 50, "timezone": "Asia/Kolkata", "templateId": null,
  "reminderOffsetsMinutes": [1440, 10] } // optional; defaults from env (R9)

// RECURRING — series (FR-003/FR-011)
{ "type": "RECURRING", "title": "Weekly therapy", "durationMinutes": 50,
  "timezone": "Asia/Kolkata",
  "firstStartLocal": "2026-06-16T16:00",  // wall-clock in `timezone` (R2)
  "recurrence": { "freq": "WEEKLY", "interval": 1, "byWeekday": [1], "count": 8 },
  "reminderOffsetsMinutes": [1440, 10], "templateId": null }

// Delegated (any type): an Assistant schedules for a host
{ "type": "SCHEDULED", "hostAccountId": "<account-uuid>", "...": "..." }
```

**Responses**

| Status | Body / code | When |
|---|---|---|
| 201 | `{ "meeting": MeetingDto, "occurrences": OccurrenceDto[], "joinLinks": JoinLinkDto[], "conflicts": ConflictDto[] }` | created; INSTANT → status `STARTED` + host/participant links issued; SCHEDULED → one occurrence; RECURRING → occurrences materialized up to horizon (R6). `conflicts` lists non-blocking host overlap warnings (C5) — empty array when none. |
| 400 | `INVALID_DURATION` | non-positive duration |
| 400 | `MEETING_START_IN_PAST` | scheduled/first start in the past |
| 400 | `INVALID_TIMEZONE` | bad IANA id |
| 400 | `INVALID_RECURRENCE_RULE` / `RECURRENCE_EMPTY` | bad rule / zero occurrences |
| 403 | `PERMISSION_DENIED` | role lacks `meeting:create` (Participant/Auditor) |
| 403 | `DELEGATION_REQUIRED` | Assistant set `hostAccountId` without a live delegation (FR-027) |
| 403 | `PLAN_LIMIT_EXCEEDED` | configured duration/concurrency cap exceeded (FR-039) |

**Audit**: `meeting.created` (+ `meeting.started` for INSTANT); `joinlink.issued` per link;
`reminder.scheduled` per reminder/occurrence.

---

## GET /orgs/:orgId/meetings

List meetings visible to the actor (FR-028). Permission: `meeting:read` (own, for Host/Assistant)
or `meeting:read:any` (org-wide, Owner/Admin/Auditor). Query:
`?status=&from=&to=&hostAccountId=&limit=&cursor=`.

**200** `{ "items": MeetingSummaryDto[], "nextCursor": string|null }` — each summary carries
`nextOccurrenceStartsAt` (UTC) + `timezone` for local display. HOST/Assistant results are
auto-filtered to own/delegated meetings regardless of query (R5).

## GET /orgs/:orgId/meetings/:meetingId

Permission: `meeting:read` / `meeting:read:any`. **200** `{ "meeting": MeetingDto }`. 404 if unknown
or not visible to the actor (HOST own-scope ⇒ another host's meeting is 404).

---

## PATCH /orgs/:orgId/meetings/:meetingId

Edit meeting-level fields (title, duration, admission/recording/layout defaults, reminder offsets).
Permission: `meeting:update`. For recurring meetings, time/recurrence edits use the **series**
endpoint in [occurrences.md](./occurrences.md); this endpoint edits non-temporal metadata.

| Status | Body / code | When |
|---|---|---|
| 200 | `{ "meeting": MeetingDto }` | applied; audited old/new |
| 409 | `INVALID_MEETING_STATE` | meeting is `CANCELLED` or `ENDED` (FR-024, US4-AS5) |
| 403 | `PERMISSION_DENIED` | lacks `meeting:update` / not owner (HOST) |

**Audit**: `meeting.updated` (old/new changed fields).

## POST /orgs/:orgId/meetings/:meetingId/reschedule

Reschedule a **non-recurring** meeting to a new start. Permission: `meeting:update`.
**Request** `{ "startsAt": "2026-06-21T10:30:00Z", "durationMinutes"?: 50 }`.

| Status | Body / code | When |
|---|---|---|
| 200 | `{ "meeting": MeetingDto, "occurrence": OccurrenceDto }` | new instant stored; **existing links stay valid** unless explicitly revoked (FR-023, US4-AS3); pending reminders recomputed (FR-037) |
| 400 | `MEETING_START_IN_PAST` | new start in the past |
| 409 | `INVALID_MEETING_STATE` | cancelled/ended |

**Audit**: `meeting.rescheduled` (old/new startsAt). Reminder recompute emits only catalog actions —
`reminder.skipped` for each superseded `PENDING` row whose `dueAt` is now past, and
`reminder.scheduled` for each new due time (there is no separate "recompute" audit action).

## POST /orgs/:orgId/meetings/:meetingId/cancel

Cancel the whole meeting (and, for recurring, all future occurrences — see series cancel in
[occurrences.md](./occurrences.md)). Permission: `meeting:cancel`.

| Status | Body / code | When |
|---|---|---|
| 200 | `{ "meeting": MeetingDto }` | status → `CANCELLED`; **all join links invalidated immediately** (FR-023, SC-006); future occurrences cancelled; pending reminders cancelled (FR-037); past occurrences retained (FR-016) |
| 409 | `INVALID_MEETING_STATE` | already cancelled or already ended (no-op/reject — edge case) |

**Audit**: `meeting.cancelled`; `joinlink.revoked` per link; `reminder.skipped`/cancelled per pending
reminder; `occurrence.cancelled` per future occurrence.

## POST /orgs/:orgId/meetings/:meetingId/start  ·  /end

Transition lifecycle (host controls; the in-call media is feature 004, not here). Permission:
`meeting:update`. `start`: `SCHEDULED → STARTED` (within join window); `end`: `STARTED → ENDED`.
Invalid transition → 409 `INVALID_MEETING_STATE`. **Audit**: `meeting.started` / `meeting.ended`.

---

## DTO shapes

```ts
MeetingDto = {
  id, organizationId, type: 'INSTANT'|'SCHEDULED'|'RECURRING',
  status: 'SCHEDULED'|'STARTED'|'ENDED'|'CANCELLED',
  title, timezone, durationMinutes,
  hostAccountId, createdByAccountId,
  admissionPolicy, recordingDefault, layoutMode,
  templateId: string|null, requiredSteps: string[],
  recurrence?: RecurrenceDto,            // recurring only
  createdAt, updatedAt,
  startedAt: string|null, endedAt: string|null, cancelledAt: string|null
}
RecurrenceDto = { freq, interval, byWeekday: number[], count: number|null, until: string|null }
OccurrenceDto = {
  id, meetingId, startsAt /*UTC*/, durationMinutes, timezone,
  status: 'SCHEDULED'|'STARTED'|'ENDED'|'CANCELLED'|'SKIPPED',
  sequence, isOverride, originalStartsAt: string|null
}
JoinLinkDto = {
  id, role: 'HOST'|'PARTICIPANT', meetingId, occurrenceId: string|null,
  url /* full shareable URL carrying the raw token */, validFrom, validUntil,
  revokedAt: string|null
}
ConflictDto = { meetingId, occurrenceId, startsAt, title }   // non-blocking overlap (C5)
```

> `JoinLinkDto.url` is the **only** place a raw token is returned (at issuance, to the issuer). It is
> never logged (pino redaction covers `*.url`/`*.joinToken`/`*.token`) and never appears in audit
> payloads (only `role`/`scope`/`validUntil`). The stored `tokenHash` is server-side only.
