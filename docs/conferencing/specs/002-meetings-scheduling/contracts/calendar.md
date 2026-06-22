# Contract: Calendar export (.ics)

Conventions & codes: [README.md](./README.md). Design: research R8; spec FR-032..FR-034, US6, C7.
One-way iCalendar export at MVP; two-way sync is V2 (a `CalendarSyncPort` is declared, not
implemented). The stored RFC 5545 RRULE string (R1) feeds export directly.

---

## GET /orgs/:orgId/meetings/:meetingId/calendar.ics

Download a standards-compliant `.ics` for a meeting/series. Permission: `meeting:read` /
`meeting:read:any`. Query: `?role=PARTICIPANT|HOST` (selects which role's join URL is embedded;
default `PARTICIPANT`).

**Response**

| Status | Content-Type / body | When |
|---|---|---|
| 200 | `text/calendar; charset=utf-8` (a `VCALENDAR`) | scheduled meeting → one `VEVENT` (title, `DTSTART`/`DTEND` UTC, duration, join URL in `URL`/description); recurring → one `VEVENT` with `RRULE` + `EXDATE` for skipped occurrences + override `VEVENT`s carrying `RECURRENCE-ID` (FR-033, US6-AS2). |
| 200 | `VEVENT` with `STATUS:CANCELLED` (or empty calendar) | meeting is `CANCELLED` — **never exported as an active event** (FR-033, US6-AS3) |
| 403 | `PERMISSION_DENIED` | lacks read permission |
| 404 | `NOT_FOUND` | unknown / not visible |

Notes:
- Instants are emitted in UTC (`DTSTART:20260620T103000Z`); attendees' calendar apps render them in
  the **importing user's** local zone (US6-AS4), consistent with R2 (the server never emits
  local-only times). A `VTIMEZONE` block for the meeting `timezone` is included so wall-clock intent
  is unambiguous for recurring series across DST.
- The embedded join URL is the role-appropriate shareable link (participant by default) — the same
  URL form as `JoinLinkDto.url`. The raw token in the URL is acceptable here because the file is the
  attendee's own copy; it remains revocable server-side (FR-019) and is excluded from logs/audit.
- The generated client consumes the `text/calendar` body via openapi-fetch `parseAs: 'text'`
  (Article XIX — no bespoke fetch layer); the web UI offers it as a download.

**Audit**: export is a read; not itself a trust-relevant state change, so not audited (consistent
with 001 treating reads as non-audited). Issuance of any *new* link embedded in the export is audited
as `joinlink.issued` if a link is minted to satisfy the export.

---

## GET /orgs/:orgId/meetings/:meetingId/occurrences/:occurrenceId/calendar.ics

Download a `.ics` for a **single occurrence** (e.g. an attendee adds just one session). Permission:
`meeting:read` / `meeting:read:any`. Produces a single `VEVENT` for that occurrence (with
`RECURRENCE-ID` if it is an override). A cancelled/skipped occurrence exports as
`STATUS:CANCELLED` or yields no event.

---

## Deferred: two-way sync (V2, C7 / FR-034)

`CalendarSyncPort` is **declared** in `meetings/calendar-sync.port.ts` with no adapter and no
external (Google/Microsoft/Apple) calls tonight. The meeting model already carries everything a
future sync needs (UTC instants, timezone, RRULE, overrides, links), so sync can attach later
without reshaping the model. Recorded in [plan.md](../plan.md) "Deferred dependencies".
