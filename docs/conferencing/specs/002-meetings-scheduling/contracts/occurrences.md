# Contract: Occurrences & series editing

Conventions & codes: [README.md](./README.md). Design: research R1/R2/R11; spec FR-013..FR-016,
US1. Single-occurrence edits affect **only** that occurrence; series edits affect **future,
not-yet-started, non-overridden** occurrences (US1-AS3/AS4, SC-004).

---

## GET /orgs/:orgId/meetings/:meetingId/occurrences

List materialized occurrences. Permission: `meeting:read` / `meeting:read:any`. Query:
`?from=&to=&status=&limit=&cursor=`.

**200** `{ "items": OccurrenceDto[], "nextCursor": string|null }` — `startsAt` UTC + `timezone` for
viewer-local display (R2). For recurring series the list reflects skips (`SKIPPED`) and overrides
(`isOverride: true`).

## GET /orgs/:orgId/meetings/:meetingId/occurrences/:occurrenceId

Permission: `meeting:read` / `meeting:read:any`. **200** `{ "occurrence": OccurrenceDto }`; 404 if
unknown / not visible.

---

## PATCH /orgs/:orgId/meetings/:meetingId/occurrences/:occurrenceId

Edit/reschedule a **single occurrence** as an exception (FR-013). Permission: `meeting:update`.
**Request** `{ "startsAt"?: "2026-06-17T11:00:00Z", "durationMinutes"?: 50 }` (a single-occurrence
reschedule to another day/time, e.g. "move next Tuesday to Wednesday 17:00" — US1-AS3).

| Status | Body / code | When |
|---|---|---|
| 200 | `{ "occurrence": OccurrenceDto }` | only this occurrence changes; marked `isOverride: true` with `originalStartsAt` preserved (the RFC 5545 `RECURRENCE-ID`); other occurrences untouched (SC-004); this occurrence's per-occurrence links stay valid for the new time; its reminders recomputed (FR-037) |
| 400 | `MEETING_START_IN_PAST` | new start in the past (edit to a past time rejected — edge case) |
| 409 | `INVALID_MEETING_STATE` | occurrence already `STARTED`/`ENDED`/`CANCELLED`/`SKIPPED` (only not-yet-started occurrences reschedule — edge case) |

**Audit**: `occurrence.rescheduled` / `occurrence.updated` (old/new).

## POST /orgs/:orgId/meetings/:meetingId/occurrences/:occurrenceId/skip

Skip/remove a single occurrence as an exception (FR-014, US1-AS6). Permission: `meeting:update`.

| Status | Body / code | When |
|---|---|---|
| 200 | `{ "occurrence": OccurrenceDto }` | status → `SKIPPED` (emitted as `EXDATE` in `.ics`); rest of series intact; this occurrence's links invalidated; its pending reminders cancelled |
| 409 | `INVALID_MEETING_STATE` | occurrence already started/ended/cancelled |

**Audit**: `occurrence.skipped`; `joinlink.revoked` (occurrence links); `reminder.skipped`.

## POST /orgs/:orgId/meetings/:meetingId/occurrences/:occurrenceId/cancel

Cancel a single occurrence (distinct from skip: cancellation is a terminal state with links
invalidated; in-progress occurrence cancel ends it). Permission: `meeting:cancel`.

| Status | Body / code | When |
|---|---|---|
| 200 | `{ "occurrence": OccurrenceDto }` | status → `CANCELLED`; that occurrence's links invalidated immediately (FR-023); pending reminders cancelled; series otherwise intact (FR-016) |
| 409 | `INVALID_MEETING_STATE` | already ended/cancelled |

**Audit**: `occurrence.cancelled`; `joinlink.revoked`; `reminder.skipped`.

---

## PATCH /orgs/:orgId/meetings/:meetingId/series

Edit the **whole series** (recurring meetings only) — change the weekly time, duration, or
recurrence rule (US1-AS4). Permission: `meeting:update`.

**Request**

```jsonc
{ "firstStartLocal"?: "2026-06-16T15:00",        // new wall-clock time (R2) — re-anchors future slots
  "durationMinutes"?: 50,
  "recurrence"?: { "freq": "WEEKLY", "interval": 1, "byWeekday": [1], "count": 8 },
  "resetOverrides"?: false }                       // when true, previously overridden occurrences revert to series default
```

| Status | Body / code | When |
|---|---|---|
| 200 | `{ "meeting": MeetingDto, "occurrences": OccurrenceDto[] }` | **future, not-yet-started, non-overridden** occurrences adopt the change; already-started/ended occurrences unchanged; previously made single-occurrence overrides preserved **unless** `resetOverrides: true` (FR-015, US1-AS4); occurrences re-materialized within horizon; reminders/links recomputed for changed occurrences |
| 400 | `INVALID_RECURRENCE_RULE` / `RECURRENCE_EMPTY` / `INVALID_DURATION` | invalid new rule/duration |
| 409 | `INVALID_MEETING_STATE` | meeting cancelled/ended |

**Audit**: `series.updated` (old/new rule + affected occurrence count).

## POST /orgs/:orgId/meetings/:meetingId/series/cancel

Cancel the whole series (FR-016, US1-AS5). Permission: `meeting:cancel`. Equivalent to the
meeting-level cancel for recurring meetings.

| Status | Body / code | When |
|---|---|---|
| 200 | `{ "meeting": MeetingDto }` | all **future** occurrences → `CANCELLED`, their links invalidated, their pending reminders cancelled; **past occurrences retained as historical records** (FR-016); meeting status → `CANCELLED` |
| 409 | `INVALID_MEETING_STATE` | already cancelled/ended |

**Audit**: `series.cancelled`; per future occurrence `occurrence.cancelled`; `joinlink.revoked`;
`reminder.skipped`.

---

### DST correctness (SC-003)

Series re-anchoring (`firstStartLocal`) and per-occurrence reschedules recompute the UTC `startsAt`
from the wall-clock in the meeting `timezone` (R2): "16:00 local weekly" stays 16:00 local across a
DST transition; spring-forward gap → next valid instant; fall-back overlap → earlier offset. The
occurrence list above is the surface the DST test suite asserts against.
