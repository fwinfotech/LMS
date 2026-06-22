# Contract: Typed error codes (feature 008)

The global filter renders every `AppException` as the binding envelope:

```json
{ "statusCode": 0, "code": "STRING", "message": "STRING", "correlationId": "STRING", "details": {} }
```

Clients branch on `code`, never on `message` (Article XI). New codes below are **added
to** `apps/api/src/common/error-codes.ts` (`ERROR_CODES`) — the additive pattern
features 002–007 used. Reused codes (`INVALID_TOKEN`, `PERMISSION_DENIED`, `NOT_FOUND`,
`NOT_ADMITTED`, `MEETING_ENDED`, `MEETING_CANCELLED`) keep their existing meaning. The
004 `MEDIA_SESSION_NOT_ACTIVE` is reused where a start/stop targets a room whose
`MediaSession` is not live.

## New codes (feature 008)

| Code | Status | Meaning | FR / spec |
|---|---|---|---|
| `RECORDING_NOT_PERMITTED` | 403 | The caller is not authorized to start/stop recording (default-deny) — a non-host (or non-permitted role) start/stop. **Recorded** `recording.start_denied` / `recording.stop_denied`. No state change, no capture. | FR-001/FR-023, US7-AS1, SC-010 |
| `CONSENT_NOT_SATISFIED` | 403 | The consent gate's required acceptance is not satisfied — recording does **not** start. **Recorded** `recording.consent_decision` (BLOCKED) + `recording.start_denied`. No capture. (The safe default *notice-shown/allowed* does not raise this; 012 hardening or a stub *not-satisfied* does.) | FR-006/FR-008, US2-AS2, SC-002 |
| `RECORDING_ACCESS_DENIED` | 403 | A non-permitted user requested an access URL for / attempted to fetch a recording (default-deny). **Recorded** `recording.access_denied`. **No URL issued, no media served.** Also: a signed token whose `recordingId`/org does not match (cross-recording / cross-org). | FR-011/FR-012/FR-023, US3-AS3/US7-AS2, SC-004 |
| `ACCESS_URL_EXPIRED` | 403 | An issued access URL is used after its expiry — it grants nothing; a fresh, re-authorized, re-logged request is required. **Recorded** `recording.access_denied` (reason `expired`). | FR-012, US3-AS4, SC-004 |
| `RECORDING_ALREADY_ACTIVE` | 409 | A start while a recording is already `ACTIVE` for this session segment — the one-active-recording pointer guards it; no second recording. (A subsequent start after a stop is a new segment, not this error.) | FR-004, US1-AS5, Edge Cases (concurrent) |
| `RECORDING_NOT_ACTIVE` | 409 | A stop when there is no `ACTIVE` recording for the session (a duplicate stop is instead an idempotent no-op returning current state). No state change. | FR-005, Article XII |
| `RECORDING_NOT_FINALIZED` | 409 | An access-URL issue / verify on a recording that has no finalized media (still `ACTIVE`/`FAILED`/never produced) — nothing to access. | FR-010, Edge Cases (zero-length) |
| `RECORDING_DELETED_BY_RETENTION` | 409 | A (permitted) access to a recording whose media was deleted by retention — a clear "deleted by retention" state; the access attempt is **still recorded**. The record/`contentHash`/custody remain provable. | FR-022, US5-AS6/US6-AS6, SC-009 |
| `RECORDING_INTEGRITY_FAILED` | 409 | The serve/verify detected a `contentHash` mismatch (tamper/corruption) — the media is **not** silently served where integrity is required; the discrepancy is surfaced + recorded. | FR-016, Edge Cases (hash mismatch), SC-005 |

> Reused: `MEDIA_SESSION_NOT_ACTIVE` (409 — start/stop on a room with no live session),
> `MEETING_ENDED` / `MEETING_CANCELLED` (409 — terminal meeting), `NOT_ADMITTED` (403 —
> reading the recording-state without an admitted presence), `PERMISSION_DENIED` (403 —
> the `@OrgScoped` admin read by a non-permitted role / auditor write), `INVALID_TOKEN`
> (403 — bad/forged session or signed-access token), `NOT_FOUND` (404 — tenant isolation).

## 403 vs 409 discipline (Articles VI, XII)

- **403 = authorization / default-deny refusal.** The caller is not *allowed* to do this
  now: not permitted to record (`RECORDING_NOT_PERMITTED`), consent not satisfied
  (`CONSENT_NOT_SATISFIED`), not permitted to access (`RECORDING_ACCESS_DENIED`), an
  expired URL (`ACCESS_URL_EXPIRED`), an auditor write or non-permitted admin read
  (`PERMISSION_DENIED`), or a bad token (`INVALID_TOKEN`). **403s on trust-relevant
  record/access actions are audited** (`recording.start_denied` / `recording.stop_denied`
  / `recording.access_denied` / `recording.consent_decision`); a bare `INVALID_TOKEN` with
  no recording context is not.
- **409 = invalid state transition (never silently coerced).** The request is well-formed
  and authorized but conflicts with current state: a recording already active
  (`RECORDING_ALREADY_ACTIVE`), not active (`RECORDING_NOT_ACTIVE`), no finalized media
  (`RECORDING_NOT_FINALIZED`), media deleted by retention (`RECORDING_DELETED_BY_RETENTION`),
  an integrity failure (`RECORDING_INTEGRITY_FAILED`), or a terminal session
  (`MEDIA_SESSION_NOT_ACTIVE`, `MEETING_ENDED`, `MEETING_CANCELLED`). The server rejects
  with 409 and makes no change.
- **404 = not visible (tenant isolation).** A recording / session / meeting in another org,
  a HOST/admin addressing another org's recording, or a recording id not in this org is
  `NOT_FOUND` — indistinguishable from nonexistent (Article VII / the 004–007 pattern).

## Frontend mapping (stack reference)

- `403 RECORDING_NOT_PERMITTED` → hide/disable the record toggle for non-hosts (the server
  `canRecord`-style signal drives the UI; the server re-checks on start — never UI-only).
- `403 CONSENT_NOT_SATISFIED` → surface the consent requirement ("recording cannot start
  until consent is satisfied"); show the niche-aware consent prompt (`consentNoticeKey`).
- `403 RECORDING_ACCESS_DENIED` / `ACCESS_URL_EXPIRED` → "you don't have access" / "this
  link has expired — request access again"; offer a fresh access request (re-authorized,
  re-logged). The client never authorizes — the serve endpoint re-verifies.
- `409 RECORDING_ALREADY_ACTIVE` / `RECORDING_NOT_ACTIVE` → reconcile by refetching
  `GET /session/:meetingId/recording` (the indicator truth); typically a stale client.
- `409 RECORDING_DELETED_BY_RETENTION` → show "this recording was deleted per retention
  policy" (the record/custody still viewable in the library, FR-022).
- `409 RECORDING_INTEGRITY_FAILED` → surface "integrity could not be verified" to
  admins/auditors (do not offer playback).

## Audit linkage

| Refusal / action | Audit action | Actor / target |
|---|---|---|
| `RECORDING_NOT_PERMITTED` on start | `recording.start_denied` | participant/guest → session (reason in `newValue`) |
| `RECORDING_NOT_PERMITTED` on stop | `recording.stop_denied` | participant/guest → recording (reason in `newValue`) |
| `CONSENT_NOT_SATISFIED` on start | `recording.consent_decision` (BLOCKED) + `recording.start_denied` | host → session |
| successful start | `recording.started` + `recording.consent_decision` (ALLOWED) | host → session (segmentSequence in `newValue`) |
| successful stop + finalize | `recording.stopped` + `recording.finalized` | host/system → recording (stopReason / contentHash in `newValue`) |
| egress/finalize failure | `recording.failed` | host/system → recording (reason in `newValue`) |
| `RECORDING_ACCESS_DENIED` / `ACCESS_URL_EXPIRED` | `recording.access_denied` | caller → recording (reason in `newValue`) |
| access-URL issued | `recording.access_url_issued` | caller → recording (capability in `newValue`) |
| URL used to view / download | `recording.viewed` / `recording.downloaded` | caller → recording |
| retention deletion | `recording.retention_deleted` | SYSTEM → recording (policy applied in `newValue`) |
| legal-hold suppressed a due deletion | `recording.legal_hold_suppressed` | SYSTEM → recording |
| legal hold applied / lifted | `recording.legal_hold_applied` / `recording.legal_hold_lifted` | actor/system → recording |
| integrity verified / mismatch | `recording.integrity_verified` / `recording.integrity_mismatch` | actor → recording |

Every recording **access** (issuance + each use) is **audited** — there is no per-viewer
telemetry analogue (research C6); unlike 004–007, access has evidentiary value and is
always recorded. The full `recording.*` catalog lives in
`packages/shared/src/audit.ts` (`RECORDING_ACTIONS`) and is added to the recorder's
runtime `KNOWN_ACTIONS` allowlist.
