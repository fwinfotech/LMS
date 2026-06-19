# API Contracts: Calendar & Scheduling

**Feature ID:** `023-calendar-scheduling`
**Base:** `/v1` · **Tag:** `calendar` · **Auth:** `JwtAuthGuard` on all routes (session-authenticated)

> Routes reflect the delivered slice. Both are read-only; no `Idempotency-Key` applies. Tenant + role come
> from the authenticated `Principal`; results are scoped to the caller's tenant and enrolled courses.

## Delivered routes

### `GET /v1/calendar`
Returns the authenticated learner's upcoming calendar items (assessment due-dates from enrolled courses),
ordered earliest-first.

- **Auth:** required (`JwtAuthGuard`). Unauthenticated → **401**.
- **200** → `CalendarEvent[]`:
  ```json
  [
    { "id": "…", "type": "assessment_due", "title": "Quiz", "dueAt": "2026-12-01T10:00:00.000Z", "courseId": "…" }
  ]
  ```
- Empty array when the learner has no enrollments or no qualifying due-dates.
- Tenant- and enrollment-scoped server-side; never returns other tenants'/courses' items.

### `GET /v1/calendar/ics`
Returns the same items as a subscribable iCalendar feed.

- **Auth:** required (`JwtAuthGuard`). Unauthenticated → **401** (no calendar data, satisfies FR-011/SC-005).
- **200** → `Content-Type: text/calendar; charset=utf-8`, body:
  ```
  BEGIN:VCALENDAR
  VERSION:2.0
  PRODID:-//Lumen LMS//Calendar//EN
  BEGIN:VEVENT
  UID:{id}@lumen
  DTSTART:20261201T100000Z
  SUMMARY:Quiz
  END:VEVENT
  END:VCALENDAR
  ```

## Typed errors

| Status | When |
|---|---|
| 401 | request not authenticated (no/invalid session) |

> Note: the spec'd 403 (feed token missing/invalid) and 422 (bad range/preference payload) do not apply to
> this slice — there is no token-gated feed path and no range/preference write endpoints (see deferred).

## Deferred routes (specified in plan, NOT built)

| Method & path | Purpose | Typed errors |
|---|---|---|
| `GET /v1/calendar/items/:id` | single item detail | 404 |
| `GET /v1/calendar/items` | paginated, range + course filter | 422 (bad range) |
| `GET /v1/calendar/reminders/preferences` | read reminder preferences | — |
| `PUT /v1/calendar/reminders/preferences` | set reminder on/off, lead-time, channel | 422 |
| `POST /v1/calendar/feed/reset` | rotate the feed token | — |
| `GET /v1/calendar/feed/:token.ics` | token-authorized, non-enumerable, rate-limited feed | 403 (token missing/invalid) |

## OpenAPI / client

The delivered routes are tagged `calendar` for the OpenAPI 3.1 document; `@repo/api-client` is regenerated
from it. No request bodies (both GET).
