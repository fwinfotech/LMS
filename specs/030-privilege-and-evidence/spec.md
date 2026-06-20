# Feature Specification: 030 — Tele-Law Privilege & Evidence

## Summary
Attorney-client PRIVILEGE markers on a tele-law session, privilege-aware RECORDING EXCLUSION (a privileged interval is excluded from the discoverable recording manifest), and a SEALED / in-camera session construct (default-deny + audited access, distinct from a generic room lock). Builds on 008 recording lifecycle and 007 breakouts.

## User Scenarios
- US1 (Privilege marking): A host (counsel) marks a privilege interval on a LIVE session (mark-start / mark-stop). A non-host attempt is refused server-side and audited. At most one interval is open per session at a time.
- US2 (Recording exclusion — THE invariant): A privileged-marked interval NEVER appears in the recording manifest. The manifest is the recording's captured span MINUS every overlapping privileged interval; the served media excludes the privileged bytes.
- US3 (Sealed / in-camera): A host seals a session. Access to the sealed session's recording manifest/state is default-deny for non-host non-admin callers and every access attempt is audited. Unsealing restores access. Sealing is distinct from the 003 lobby room-lock (admission) — it gates EVIDENCE/recording disclosure.
- US4 (Custody): Every privilege mark/close/redaction and every seal/unseal/access-denied is an append-only, PII-free custody record.

## Functional Requirements
- FR-001 Host-only privilege marking on a live MediaSession; default-deny re-checked server-side; audited (privilege.mark_denied on refusal).
- FR-002 One open privilege interval per session (guarded CAS); mark-stop closes it.
- FR-003 The recording manifest excludes every privileged interval overlapping the recording's captured span (fail-closed for an OPEN interval).
- FR-004 The served media for a recording excludes privileged intervals (via the redaction port; mock in dev/tests).
- FR-005 Sealed-session access is default-deny + audited; only host/admin may read a sealed session's manifest.
- FR-006 Server-authoritative resolve: an OPEN interval on an ended session is closed + redacted (no un-redacted privileged span on host disconnect).
- FR-007 All privilege/seal custody is append-only and PII-free (timing, ids, labels-as-keys — never content, never names).
- FR-008 Tenant isolation: every row organizationId-scoped; cross-org reads => NOT_FOUND.

## Key Entities
RecordingPrivilegeInterval, PrivilegeIntervalEvent (append-only), SealedSession, SealedSessionAccessEvent (append-only). See plan.

## Out of Scope (follow-ups, not dropped)
- Live byte-level egress redaction (behind PRIVILEGE_REDACTION_PORT + mock; live LiveKit egress cut is a flagged follow-up).
- Auto-locking the lobby on seal (orthogonal; documented follow-up).
- The LEGAL template seed defaulting privilege/seal posture (host-driven marking ships independently).

## Success Criteria
- SC-001 A privileged interval is provably absent from the manifest and served bytes (US2 invariant test).
- SC-002 A non-host mark and a sealed-session read by a non-permitted caller are both 403 + audited.
- SC-003 Gate-green (typecheck/lint/test/build) with no rbac.test.ts churn (recording:read reused, no new permission).