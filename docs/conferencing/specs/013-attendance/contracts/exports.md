# Contract: Attendance exports (CSV + server-rendered PDF) — audited artifacts

The attendance report (single session or a date range) exports to **CSV** (machine-readable) and
a **server-rendered PDF** (self-describing, human-readable). Both are produced **server-side** as
artifacts and returned **inline** as the response body. **Generating an export is an audited
action** (`attendance.exported` through the 009 recorder + an `AttendanceExport` row). An empty
range yields a **valid empty** artifact (well-formed, zero data rows), still audited.

## `GET /orgs/:orgId/attendance/export`

`@OrgScoped`, `@RequirePermission('attendance:read')` (Owner/Admin/Auditor; Host own-scope).
`@Header('cache-control', 'no-store')` (the consent-export precedent).

**Query** (`AttendanceExportQueryDto`) — same filters as the report (attendance-report.md) plus
`format`:
```
?format=csv|pdf              // required
&meetingId=<uuid> | &mediaSessionId=<uuid> | &from=…&to=…   // the scope (SESSION or DATE_RANGE)
&participantKey=… &verdict=…  // optional refinements
```

**Response 200**:
- `format=csv` → `Content-Type: text/csv; charset=utf-8`, body = CSV string. Columns:
  `subject_kind, subject_id, subject_name, meeting_id, session_date, first_join, last_leave,
  credited_minutes, breakout_minutes, late_join, early_leave, derived_verdict, effective_verdict,
  participation_score, certificate_status`. Header row always present; zero data rows for an empty
  range.
- `format=pdf` → `Content-Type: application/pdf`, body = PDF bytes (dependency-free server-rendered;
  R6). The PDF self-describes: a header (org name, scope/date-range, generated-at), a table of the
  same columns, multi-page on overflow; an empty range renders the header + a "no attendance in
  range" line.

## Behavior

1. Run the same role-/tenant-scoped query as the report (Host own-scope filter applies).
2. Serialize to CSV (`attendance-csv.ts`, a pure function) or render to PDF
   (`attendance-pdf.ts`, dependency-free).
3. **Audit**: write an `AttendanceExport` row (`scope`, `meetingId`/`mediaSessionId` or
   `rangeFrom`/`rangeTo`, `format`, `rowCount`, `exportedByAccountId`, `correlationId`) **and**
   emit `attendance.exported` through the 009 recorder (the acting viewer, the scope/range, the
   format, the row count — facts only; for a SESSION-scoped export the event targets
   `MediaSession` so it lands on the timeline; a DATE_RANGE export targets the org/meeting and is
   in the audit explorer, not a single session timeline — "where session-scoped", FR-030).
4. Return the artifact bytes/string.

## Errors

- **400** `VALIDATION_ERROR` — missing/invalid `format`, or no scope (`meetingId` /
  `mediaSessionId` / `from`+`to`) supplied.
- **403** `PERMISSION_DENIED` — not permitted (recorded). Auditor **may** export (it is a read;
  the Auditor holds `attendance:read` and stays read-only — the `chat:export`/`recording:read`
  precedent).
- **404** `NOT_FOUND` — a foreign `:orgId` / scoped id (cross-tenant indistinguishable).

> **Empty-range guarantee** (SC-007): an export of a range/scope with no qualifying attendees
> returns a **valid empty** CSV (header only) / PDF (header + empty-state line) with HTTP 200 and
> is still audited (`rowCount: 0`) — never an error.
