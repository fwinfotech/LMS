# Contract: Finalize a session's attendance

Server-authoritative, **idempotent** derivation + completion-rule evaluation for a whole
session. Re-running converges (re-derives the baseline, preserves overrides). Triggers the 011
`ATTENDANCE` required-step verdict to become satisfiable. Emits `attendance.finalized` through
the 009 recorder (targets `MediaSession` → appears on the timeline).

## `POST /orgs/:orgId/sessions/:mediaSessionId/attendance:finalize`

Admin/host path (`@OrgScoped`, `@RequirePermission('attendance:manage')`; Host limited to own
sessions at the service layer). There is also a host-session-token variant for the in-session
close flow: `POST /sessions/:mediaSessionId/attendance:finalize` with the host token in-body
(token-in-handler, like the recording surface) — same semantics.

**Path params**: `orgId` (uuid), `mediaSessionId` (uuid).

**Request body** (`FinalizeAttendanceDto`):
```jsonc
{
  "correlationId": "c-...",        // optional; generated if absent
  "issueCertificates": true         // optional (default false); when true, also run idempotent issuance for a CERTIFICATE-step session
}
```

**Response 200** (`AttendanceFinalizeResultDto`):
```jsonc
{
  "mediaSessionId": "…",
  "meetingId": "…",
  "finalizedAt": "2026-06-13T10:30:00.000Z",
  "recordCount": 12,                // attendance records derived
  "presentCount": 9,                // effective verdict PRESENT
  "partialCount": 1,
  "absentCount": 2,
  "certificatesIssued": 9,          // 0 when issueCertificates=false or no CERTIFICATE step
  "effectiveLengthSec": 3540,
  "effectiveLengthBasis": "ACTUAL"
}
```

## Behavior

1. Resolve the session + its meeting (tenant-scoped; host own-scope check). Foreign/unknown →
   **404**.
2. **Derive** every participant's `AttendanceRecord` (segment-sum; R1/R-duration), **preserving**
   any existing override (R4). Idempotent upsert per `(mediaSessionId, resolvedIdentityKey)`.
3. **Evaluate** the completion rule server-side (R3) → `derivedVerdict`; compute the
   participation score (non-content).
4. Set `finalizedAt` on the records; this makes the 011 `ATTENDANCE` verdict port return
   `ALLOWED` (`source: 'ATTENDANCE_FINALIZED'`).
5. If `issueCertificates` and the meeting declares a `CERTIFICATE` step (or always when
   requested): run **idempotent** certificate issuance for every effective-PRESENT subject (see
   certificates.md) → the 011 `CERTIFICATE` verdict becomes satisfiable.
6. Emit `attendance.finalized` (target `MediaSession`; `newValue` = the counts, PII-free) +
   one `attendance.certificate_issued` per newly-issued certificate.

## Errors

- **404** `NOT_FOUND` — unknown/foreign session or meeting (cross-tenant indistinguishable).
- **403** `PERMISSION_DENIED` — non-permitted actor, or a host finalizing a session they do not
  own; recorded (`attendance.action_denied`).
- **409** `INVALID_STATE` — only if a future precondition is violated (none at V1; finalize is
  always re-runnable). Concurrent finalizes converge (the unique upsert + guarded `finalizedAt`),
  never double-finalize (SC-013).

> **011 seam note**: finalize does NOT write `MeetingRequiredStep` directly. It makes the
> attendance/certificate **verdict** (read by `ATTENDANCE_VERDICT_PORT`) turn `ALLOWED`; 011's
> own `satisfy` endpoint (or the gate read) then flips the step SATISFIED with
> `satisfactionSource = 'ATTENDANCE_FINALIZED' | 'CERTIFICATES_ISSUED'`. 011's contract is
> unchanged (FR-027/FR-028).
