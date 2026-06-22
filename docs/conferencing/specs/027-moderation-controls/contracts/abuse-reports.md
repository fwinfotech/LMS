# Contract — Abuse reporting: file + staff review (US3)

Two planes, two controllers.

- `AbuseReportController` — `@ApiTags('session')`, `@Controller('session')`, `@Public()`. The reporting participant's session token is verified in-handler (body field `sessionToken`).
- `AbuseReportAdminController` — `@ApiTags('session')`, `@Controller('orgs/:orgId')`, `@OrgScoped()` + `@RequirePermission('session:moderate')`, member session Bearer + `TenantPrismaService`.

The free-text `note` is the ONLY PII field: stored as evidence, shown to a reviewer in the staff list, NEVER in an audit payload or a realtime delta (FR-006).

## DTOs

```jsonc
// FileAbuseReportDto (request)
{
  "sessionToken": "string (min 1) — the reporting participant token",
  "category": "HARASSMENT | HATE_SPEECH | SEXUAL_CONTENT | SELF_HARM | SPAM | OTHER",  // required
  "reportedParticipantId": "uuid",   // optional — omit for a general meeting report
  "note": "string (<=2000)"          // optional free text (PII — never audited)
}

// AbuseReportReceiptDto (participant-facing response — NEVER echoes the note)
{
  "reportId": "uuid",
  "category": "<AbuseCategory>",
  "reportState": "OPEN | REVIEWING | RESOLVED | DISMISSED",
  "createdAt": "date-time"
}

// AbuseReportItemDto (staff-facing — includes the note for the reviewer)
{
  "reportId": "uuid",
  "meetingId": "uuid",
  "category": "<AbuseCategory>",
  "reportState": "<AbuseReportState>",   // the CURRENT state (latest event)
  "reporterResolvedIdentityKey": "string",
  "reportedParticipantId": "uuid | null",
  "note": "string | null",               // shown to staff only
  "createdAt": "date-time"
}

// AbuseReportListDto
{ "reports": [ AbuseReportItemDto, ... ] }   // newest first

// ReviewAbuseReportDto (request)
{ "decision": "REVIEW | RESOLVE | DISMISS" }

// AbuseReportListQueryDto (query)
{ "meetingId": "uuid" }   // optional filter
```

## Routes

### POST `/session/{meetingId}/abuse-reports` — `@Public`
- **Auth:** the reporting participant's session token (verified in-handler). Must be a participant of this room.
- **Request:** `FileAbuseReportDto`.
- **Behavior (FR-005):** creates the append-only `AbuseReport` (`reportState=OPEN`) + the FILED `AbuseReportEvent` (one transaction). `note` is stored as evidence. Pushes a staff-only `abuseReported` delta (`{ reportId, category, createdAt }` — no note); audits `moderation.abuse_reported` (`newValue: { category }` — no note).
- **Response:** `201` `AbuseReportReceiptDto` (never echoes the note).
- **Errors:** `404 NOT_FOUND` (caller not a participant, or unknown `reportedParticipantId`); `400 VALIDATION_FAILED` (missing/invalid `category`); `403 INVALID_TOKEN`.

### GET `/orgs/{orgId}/abuse-reports` — `@OrgScoped` + `session:moderate`
- **Auth:** member Bearer; Owner/Admin org-wide, HOST own-scope (own meetings' reports only).
- **Query:** `AbuseReportListQueryDto` (optional `meetingId`).
- **Behavior (FR-005):** lists reports newest-first via `TenantPrismaService`; each item's `reportState` is the CURRENT state (the latest `AbuseReportEvent.newState`, not the filed row column).
- **Response:** `200` `AbuseReportListDto`.
- **Errors:** `403 PERMISSION_DENIED` (no `session:moderate`); foreign `:orgId` → `404 NOT_FOUND`.

### POST `/orgs/{orgId}/abuse-reports/{reportId}/review` — `@OrgScoped` + `session:moderate`
- **Auth:** member Bearer; Owner/Admin org-wide, HOST own-scope (the report's meeting must be hosted by the actor, else `NOT_FOUND`).
- **Request:** `ReviewAbuseReportDto` — `REVIEW` → `REVIEWING`, `RESOLVE` → `RESOLVED`, `DISMISS` → `DISMISSED`.
- **Behavior (FR-005):** APPENDS an `AbuseReportEvent` (`previousState`→`newState`) — the `AbuseReport` row stays immutable evidence (the DB trigger refuses an UPDATE). Audits `moderation.abuse_review_started` / `_resolved` / `_dismissed` (oldValue/newValue carry the report state — never the note).
- **Response:** `200` `AbuseReportItemDto` (with the new `reportState`).
- **Errors:** `403 PERMISSION_DENIED`; `404 NOT_FOUND` (foreign org/report, or a HOST reviewing a report for a meeting they do not host).
