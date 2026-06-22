# Contract: Attendance report (per-session + date-range) and participant self-view

A composed **read** over `AttendanceRecord` (no separate stored ledger). Role-scoped: Owner/
Admin/Auditor see org-wide; a Host sees only their own sessions; a participant sees only their
own record. Reads are NOT audited (self/admin reads are not trust-relevant — the 004/006/008
convention); **exports** are audited (see exports.md).

## `GET /orgs/:orgId/attendance` — the report (admin/host)

`@OrgScoped`, `@RequirePermission('attendance:read')` (Owner/Admin/Auditor; Host own-scope via a
service-layer `Meeting.hostAccountId` filter).

**Query** (`AttendanceReportQueryDto` — all optional; combined filters intersect):
```
?meetingId=<uuid>            // single meeting/series
&mediaSessionId=<uuid>       // single session
&participantKey=acct:<id>|guest:<id>   // single participant
&from=2026-06-01T00:00:00Z   // date-range start (inclusive)
&to=2026-06-30T23:59:59Z     // date-range end (inclusive)
&verdict=PRESENT|PARTIAL|ABSENT
&cursor=<opaque>&limit=50    // keyset pagination
```

**Response 200** (`AttendanceReportDto`):
```jsonc
{
  "items": [
    {
      "recordId": "…",
      "meetingId": "…",
      "mediaSessionId": "…",
      "occurrenceId": null,
      "subject": { "type": "ACCOUNT|GUEST", "accountId": "…", "guestId": null, "displayName": "Asha" },
      "creditedMinutes": 47,            // segment-sum (NOT wall-clock)
      "breakoutMinutes": 12,
      "firstJoinAt": "…", "lastLeaveAt": "…",
      "lateJoin": false, "earlyLeave": true,
      "effectiveLengthMinutes": 59, "effectiveLengthBasis": "ACTUAL",
      "derivedVerdict": "PARTIAL",
      "effectiveVerdict": "PRESENT",     // override ?? derived (R4)
      "overridden": true,
      "override": { "byAccountId": "…", "at": "…", "priorDerivedVerdict": "PARTIAL", "reason": "joined by phone" },
      "participationScore": 72,
      "scoreInputs": { "proportionPresent": 0.8, "continuity": 0.6, "joinedBreakout": true },
      "certificate": { "id": "…", "status": "ISSUED", "issuedAt": "…" }  // null if none
    }
  ],
  "nextCursor": null
}
```

**Errors**: **403** `PERMISSION_DENIED` (not permitted); **404** for a foreign `:orgId`. A Host
querying outside their own sessions simply returns an empty/own-scoped result (own-scope filter),
never another host's rows.

## `GET /sessions/:mediaSessionId/attendance/me` — participant self-view

Token-in-handler (the participant's session token, in-body or `?token=` per the media-surface
convention). Returns **only the caller's own** `AttendanceRecord` for that session (the same item
shape, minus other subjects). A caller with no record for the session → **404**. Never exposes
another participant's attendance (FR-033).

## `GET /accounts/me/certificates` (and the guest equivalent via the self token)

The participant's own issued certificates (id, session/meeting label, criteria, issuedAt,
status, the verify link) — own only.

## Notes

- All durations are reported in **minutes** (rounded from the stored seconds) for the human
  report; the export carries the same.
- `effectiveVerdict` and `overridden` are derived in the mapper from the stored
  `overrideVerdict ?? derivedVerdict` (R4) — the UI renders present/absent as an explicit text
  label/badge (never color-only; WCAG 2.2 AA).
