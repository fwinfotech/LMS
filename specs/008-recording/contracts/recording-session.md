# Contract: Recording control (`/session`) — feature 008

The **public** host/participant recording-control surface (US1, US2, US7). `@Public()`,
the feature-002 `meeting_host` / `guest_session` token verified **in-handler**; host-only
controls re-check the host signal **server-side** (default-deny + recorded). Lives in
`apps/api/src/recording/recording.controller.ts` (a 004 sibling module). All write DTOs
carry `sessionToken` in the body; the read takes `Authorization: Bearer <token>`.

`{recording}` = `RecordingDto`, `{recordingState}` = `RecordingStateDto` (shapes at the
bottom). Errors: see [errors.md](./errors.md).

---

## POST `/session/:meetingId/recording/start` — start recording (host-only, consent-gated)

Authorizes the caller as the host (control plane), **consults the `ConsentGatePort`**
(012 seam; safe default *notice-shown/allowed*), and — only if the gate is satisfied and
no recording is already active for this session segment — starts egress (004
`MediaServerPort`), sets `MediaSession.recordingActive=true` + the guarded
`activeRecordingId` pointer, **broadcasts the indicator** to all participants
(`recordingState`), and records `recording.started` + the `recording.consent_decision`.

- **Auth**: `meeting_host` token (in-handler). A non-host → `403 RECORDING_NOT_PERMITTED`
  (recorded `recording.start_denied`). The right to record is **not** UI-only — a direct
  call by a non-host is refused server-side (US7-AS4/SC-010).
- **Consent**: the gate is consulted; a *not-satisfied* verdict → `403
  CONSENT_NOT_SATISFIED` (no capture, recorded `recording.consent_decision` BLOCKED +
  `recording.start_denied`). The safe default proceeds after the notice (US2).
- **Idempotency**: a start while a recording is already `ACTIVE` for this session segment
  → `409 RECORDING_ALREADY_ACTIVE` (no second recording; the one-active pointer guards
  it). A subsequent start after a prior stop creates a **new segment** (FR-004).
- **Body**: `{ sessionToken: string }`.
- **Request** `application/json`:
  ```json
  { "sessionToken": "<meeting_host token>" }
  ```
- **200** `{recording}` — the new `ACTIVE` recording (status `ACTIVE`, `startedAt`,
  `segmentSequence`). The indicator is broadcast to the room.
- **403** `RECORDING_NOT_PERMITTED` (not host) | `CONSENT_NOT_SATISFIED` (gate not
  satisfied) | `INVALID_TOKEN`.
- **409** `RECORDING_ALREADY_ACTIVE` | `MEDIA_SESSION_NOT_ACTIVE` (meeting ended/cancelled
  or no live session) | `MEETING_ENDED` | `MEETING_CANCELLED`.
- **404** `NOT_FOUND` (meeting in another org / not the caller's host meeting).
- **Audit**: `recording.started` (host → session, `newValue:{ recordingId, segmentSequence }`)
  + `recording.consent_decision` (host → session, `newValue:{ outcome }`). On refusal:
  `recording.start_denied` (+ `recording.consent_decision` BLOCKED when consent-blocked).

---

## POST `/session/:meetingId/recording/stop` — stop recording (host-only)

Stops egress, **finalizes** the media (object store `put` + `contentHash`), sets
`recordingActive=false` + clears `activeRecordingId`, **clears the indicator** for all
participants, and records `recording.stopped` + `recording.finalized` (carrying the
`contentHash`). An egress/finalize failure marks the recording `FAILED` (not a silent
success) and records `recording.failed` (SC-013).

- **Auth**: `meeting_host` token (in-handler). A non-host → `403 RECORDING_NOT_PERMITTED`
  (recorded `recording.stop_denied`).
- **Idempotency**: a stop on a recording that is not `ACTIVE` is an idempotent no-op
  returning the current `{recording}` (a duplicate stop) — or `409 RECORDING_NOT_ACTIVE`
  if there is no active recording at all for the session (Article XII).
- **Body**: `{ sessionToken: string }`.
- **200** `{recording}` — the now-`FINALIZED` (or `FAILED`) recording (`stoppedAt`,
  `stopReason`, `durationMs`, `contentHash` when finalized). The indicator is cleared.
- **403** `RECORDING_NOT_PERMITTED` | `INVALID_TOKEN`.
- **409** `RECORDING_NOT_ACTIVE`.
- **404** `NOT_FOUND`.
- **Audit**: `recording.stopped` (host → recording, `newValue:{ stopReason }`) +
  `recording.finalized` (host → recording, `newValue:{ contentHash, sizeBytes, durationMs }`)
  OR `recording.failed` on an egress/finalize failure. On refusal: `recording.stop_denied`.

> **Server-authoritative resolve (no endpoint):** a host disconnect / session-end while
> recording is `ACTIVE` triggers the **same finalize/stop** server-side (via the 004
> reconcile/session-end path — IP-6), with `stopReason = HOST_DISCONNECT | SESSION_ENDED`,
> the indicator resolved for all, and `recording.stopped` recorded. No indefinite phantom
> indicator persists.

---

## GET `/session/:meetingId/recording` — read the room's recording state

The participant/host read of the room-level recording state — drives the **indicator**
on join (a participant entering an already-recording session immediately sees it, FR-003)
and reconciles after a missed socket frame. Any admitted participant may read (it is the
same not-secret indicator they see); content/access is NOT served here.

- **Auth**: `Authorization: Bearer <guest_session | meeting_host>` (in-handler).
- **200** `{recordingState}` — `{ recordingActive, activeRecordingId|null,
  consentNoticeKey|null }`. `recordingActive` reflects **current** state (a late joiner
  sees `true` if recording is in progress). `consentNoticeKey` is the niche-aware
  consent-notice i18n key (011 seam) surfaced when recording is active / about to start.
- **403** `INVALID_TOKEN` | `NOT_ADMITTED`.
- **404** `NOT_FOUND`.
- **Audit**: none — a self-read of the indicator is not trust-relevant (the 004/006/007
  self-read convention; no `recording.read` action).

---

## DTO shapes

```ts
// RecordingDto — the recording segment (recording.mappers.ts is the single projection point).
interface RecordingDto {
  id: string;
  meetingId: string;
  status: 'PENDING' | 'ACTIVE' | 'FINALIZED' | 'FAILED' | 'DELETED_BY_RETENTION';
  startedByDisplayName: string;       // claimed name of the authorizing host (attribution)
  startedAt: string;                  // ISO-8601
  stoppedAt: string | null;
  stopReason: 'HOST_STOPPED' | 'HOST_DISCONNECT' | 'SESSION_ENDED' | 'EGRESS_FAILED' | 'SYSTEM' | null;
  segmentSequence: number;            // 0-based segment index (FR-004)
  durationMs: number | null;
  contentHash: string | null;         // sha256 hex; null until FINALIZED (FR-015)
  sizeBytes: number | null;
  // Retention/custody facts (surfaced to the host/admin; PII-free):
  retentionPolicyApplied: string | null;
  legalHold: boolean;
  deletedAt: string | null;           // media-deletion time (retention); null = media present
}

// RecordingStateDto — the room-level indicator truth (drives the indicator on join).
interface RecordingStateDto {
  recordingActive: boolean;           // current state (FR-002/FR-003) — never silent
  activeRecordingId: string | null;   // the ACTIVE Recording id, or null
  consentNoticeKey: string | null;    // niche-aware consent-notice i18n key (011 seam), when recording
}

// Write DTO (class-validator):
class StartRecordingDto { sessionToken!: string; }   // @IsString @IsNotEmpty
class StopRecordingDto  { sessionToken!: string; }   // @IsString @IsNotEmpty
```

> `@ApiProperty({ type })` is explicit on every DTO field (tsx/esbuild emit no decorator
> metadata — repo gotcha). The global `ValidationPipe` (whitelist + forbidNonWhitelisted)
> rejects unknown fields.
