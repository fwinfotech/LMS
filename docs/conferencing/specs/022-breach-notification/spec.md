# Feature 022 — Personal-Data Breach Notification (DPDP s.8(6))

## Summary
When a personal-data breach is discovered, the Data Fiduciary (the org) must, under
DPDP s.8(6), notify the Data Protection Board and each affected Data Principal. This
feature gives an org Admin/Owner a server-authoritative workflow to: file a breach
incident, derive the affected-principal cohort from the affected meetings/recordings,
dispatch the Board notice + each principal notice through the existing notification
delivery seam (no-live-send), and keep an append-only evidence ledger + an auditable
status lifecycle.

## User scenarios
- US1 (Admin files a breach): As an Owner/Admin I record a breach (description,
  discoveredAt, affected data-class labels, affected meeting/recording ids) so the
  s.8(6) clock and workflow start. → a BreachIncident in status OPEN; audit
  `breach.incident_opened`.
- US2 (Assess the blast radius): As an Admin I assess the incident so the affected
  cohort is computed and recorded. → distinct affected accounts + guests derived from
  AttendanceRecord (and Recording→meeting) for the affected meetings, plus scoped
  GuestIdentity rows; counts persisted; OPEN→ASSESSED; audit `breach.assessed`.
- US3 (Notify Board + principals): As an Admin I notify, so the Board and every
  affected principal receive the s.8(6) notice. → one BREACH_BOARD_NOTICE to the Board
  recipient + one BREACH_PRINCIPAL_NOTICE per principal, delivered through 016;
  ASSESSED→NOTIFIED; audit `breach.board_notified` + `breach.principals_notified`.
- US4 (Idempotent re-notify): Re-invoking notify (a retry, a double-click) never
  double-sends — every recipient de-dupes; the ledger has exactly one row per recipient.
- US5 (Close): As an Admin I close a resolved incident. → CLOSED; audit
  `breach.incident_closed`. Auditor can view the whole trail but mutate nothing.

## Functional requirements
- FR-001 An Admin/Owner (breach:manage) MAY create a breach incident; a non-permitted
  caller is denied (default-deny → 403); a foreign org → 404.
- FR-002 The system MUST derive the affected-principal cohort as the DISTINCT set of
  accounts and (non-erased) guests linked to the affected meetings (via AttendanceRecord
  and Recording.meetingId) and scoped GuestIdentity rows; the cohort never crosses org.
- FR-003 The system MUST persist cohort counts on the incident before any dispatch
  (no notify before assess).
- FR-004 The system MUST dispatch one Board notice and one notice per affected principal
  THROUGH the existing 016 delivery seam (no-live-send), recorded as notable sends.
- FR-005 Dispatch MUST be idempotent: a re-fired notify produces no second send and no
  duplicate ledger row (the NotificationLog + BreachNotification dedupe-key guards).
- FR-006 Every trust-relevant transition (open/assess/board-notified/principals-notified/
  close) MUST emit a PII-free audit event through the 009 hash-chained recorder.
- FR-007 The per-dispatch evidence ledger (BreachNotification) MUST be append-only at the
  DB level; the incident status row is mutable by design (lifecycle).
- FR-008 No audit payload, log line, or board-notice may carry a principal-identity list,
  recipient address, or the breach description body (Article XIV PII-minimization).
- FR-009 An already-erased principal (GuestIdentity.erasedAt set) MUST be excluded from
  the cohort (never re-contacted), recorded as an absence, never a silent drop.

## Out of scope / follow-ups (recorded, not dropped)
- A @Cron 72h-deadline reminder sweeper (BREACH_DEADLINE_SWEEP_ENABLED) flagging
  un-notified incidents — deferred; not needed for a correct, idempotent, request-driven
  slice.
- Live Board/email transport — stays behind the existing no-live-send adapter.
- A web/admin UI surface — API + contract only tonight (the per-feature build cadence).
- Per-principal localized breach-notice content beyond en/hi built-ins.

## Success criteria
- SC-001 create→assess→notify→close is green end-to-end with the five breach.* events in
  the hash chain, all PII-free.
- SC-002 notify() twice → second pass all DEDUPED; one NotificationLog + one
  BreachNotification per recipient.
- SC-003 breach_notification UPDATE/DELETE refused by trigger; breach_incident UPDATE ok.
- SC-004 Auditor reads the trail, manages nothing (rbac matrix test).
- SC-005 Cohort is tenant-isolated and excludes erased guests.