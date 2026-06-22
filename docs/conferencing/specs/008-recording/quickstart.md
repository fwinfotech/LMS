# Quickstart: Recording & Playback (feature 008)

How to exercise feature 008 locally and verify it against its acceptance criteria
**without a live SFU and without live cloud storage**. The control plane (start/stop,
consent gate, finalize + `contentHash`, indicator broadcast, access authorization +
signed URLs, retention, records) runs and is fully testable; the media plane (the SFU
egress that produces the bytes) is mocked at the `MediaServerPort` boundary, and the
object store is the **filesystem-fallback adapter** (real encrypted files under a temp
dir) — so no real SFU is contacted and no live cloud is used in dev/tests. This feature
is a **004 sibling module** — the `/session` gateway (for the indicator), the
`MediaServerPort` (extended with egress), and the reconcile path are reused.

Prerequisites: features 001–007 are in place; Postgres 17 dev DB is up
(`postgresql://videomeet:videomeet@localhost:5434/videomeet`, container `videomeet-pg`);
`pnpm install` has run.

---

## 1. Database — additive migration

```bash
# from repo root
pnpm --filter @repo/database migrate:dev -- --name recording
```

Adds `Recording`, `RecordingAccessGrant`, `RecordingAccessEvent`,
`RecordingLifecycleEvent` and enums `RecordingStatus`, `RecordingStopReason`,
`RecordingAccessCapability`, `RecordingAccessEventType`, `RecordingLifecycleEventType`,
plus the additive `MediaSession.activeRecordingId` pointer and back-relations (see
[data-model.md](./data-model.md)). The generated client regenerates on `postinstall`.
**Ordering**: the migration directory MUST sort **after** `20260612010000_breakouts`
(file it `20260612020000_recording` or later) — `Recording` FKs `MediaSession` (004) and
`MediaSession.activeRecordingId` FKs `Recording`. Verify with a fresh-DB
`prisma migrate deploy` of all migrations. No non-declarative SQL is required for 008
(the append-only triggers on the recording/audit rows are feature 009's; immutable by
service convention now).

Confirm the new models/enums are re-exported from `@repo/database` and that the four
new models were added to `TENANT_OWNED_MODELS` (`packages/database/src/tenant.ts`).

## 2. Environment

Add to `apps/api/.env` (and `.env.example`) — all have safe defaults, so dev works with
none set:

```bash
RECORDING_RETENTION_DEFAULT_DAYS=30        # safe default window (meeting-end + N days) when 014 supplies none (FR-019)
# Optional per-vertical override map (therapy shorter, education longer) — JSON, safe default applies otherwise
RECORDING_RETENTION_DEFAULT_BY_VERTICAL='{"therapy":7,"legal":365,"education":180,"fitness":30}'
RECORDING_ACCESS_URL_TTL_SEC=300           # signed access URL lifetime (FR-012); after expiry a fresh request is required
RECORDING_RETENTION_SWEEP_ENABLED=true     # mount the retention @Cron sweeper? false ⇒ tests invoke sweepDueRecordings() (Article X)
RECORDING_STORAGE_DIR=.recordings          # filesystem-fallback object store root (dev/tests); S3 adapter is the prod binding
RECORDING_ENC_KEY=<base64 32 bytes>        # AES-256-GCM key for encrypt-at-rest (same shape as MFA_ENC_KEY); dev has a default
```

The SFU stays mocked: `LIVEKIT_URL` empty ⇒ the egress default does not connect (no real
capture). The object store stays local: the filesystem adapter writes **real AES-256-GCM
encrypted** files under `RECORDING_STORAGE_DIR`. `SESSION_REALTIME_ENABLED=false` in tests
so no socket opens. The consent gate, retention-policy, and template ports resolve to their
**safe-default adapters** unless a test binds a stub.

## 3. Contract regeneration (Article XI/XIX)

After the API endpoints exist, regenerate + commit the client:

```bash
pnpm --filter @repo/api-client generate   # runs openapi:emit first
```

This refreshes `packages/api-client/src/schema.ts` (committed) with the new
`/session/.../recording*`, `/recordings/*`, and `/orgs/:orgId/recordings*` operations so
web/admin consume them through `@repo/api-client` only. MSW handlers for the web/admin
tests are generated from the same OpenAPI document. (The signed media-download GET is a
direct browser GET to a capability URL — not a generated client call.)

## 4. Quality gates (must be green before the stage reports success)

```bash
pnpm -r typecheck && pnpm -r lint && pnpm -r test && pnpm -r build
```

Set `$env:DATABASE_URL` to the dev DB before running DB-hitting tests.

---

## 5. Exercise the control plane (no live media, no live cloud)

Recording control extends `/session` (the 004 base); access uses `/recordings`. Use the
same `guest_session` / `meeting_host` token used to mint the 004 media credential (obtain
it via the 003 admission → 004 `POST /session/media-token` flow). `<HOST_TOKEN>` is the
host token, `<PARTICIPANT_TOKEN>` an admitted participant token; `<MID>` the meeting id.

```bash
# Read the room recording state (drives the indicator; any admitted participant may read)
curl -s http://localhost:3000/session/<MID>/recording \
  -H "Authorization: Bearer <HOST_TOKEN>"
# → { "recordingActive": false, "activeRecordingId": null, "consentNoticeKey": "..." }

# Host starts recording (consent gate consulted — safe default allows after the notice)
curl -s -X POST http://localhost:3000/session/<MID>/recording/start \
  -H 'content-type: application/json' -d '{ "sessionToken": "<HOST_TOKEN>" }'
# → 200 RecordingDto (status ACTIVE); indicator broadcast to ALL participants

# Default-deny: a participant start/stop is blocked + recorded
curl -s -X POST http://localhost:3000/session/<MID>/recording/start \
  -H 'content-type: application/json' -d '{ "sessionToken": "<PARTICIPANT_TOKEN>" }'
# → 403 RECORDING_NOT_PERMITTED  (recording.start_denied recorded)

# Host stops recording → finalize (object store put + contentHash); indicator clears
curl -s -X POST http://localhost:3000/session/<MID>/recording/stop \
  -H 'content-type: application/json' -d '{ "sessionToken": "<HOST_TOKEN>" }'
# → 200 RecordingDto (status FINALIZED, contentHash set); recording.stopped + recording.finalized recorded

# Issue a signed, expiring, single-recording-scoped access URL (default-deny)
curl -s -X POST http://localhost:3000/recordings/<RID>/access \
  -H 'content-type: application/json' \
  -d '{ "sessionToken": "<HOST_TOKEN>", "capability": "DOWNLOAD" }'
# → 200 { "url": "/recordings/<RID>/media?token=...", "capability":"DOWNLOAD", "expiresAt":"..." }
#   (recording.access_url_issued recorded). A non-permitted caller → 403 RECORDING_ACCESS_DENIED.

# Use the signed URL to download (the serve endpoint re-verifies the token server-side)
curl -s "http://localhost:3000/recordings/<RID>/media?token=<SIGNED>" --output rec.bin
# → 200 (decrypted media stream); recording.downloaded recorded. Expired/forged token → 403.

# Admin recording library + per-recording access log (@OrgScoped, auditor read-only)
curl -s "http://localhost:3000/orgs/<ORG>/recordings" -H "Authorization: Bearer <ADMIN_TOKEN>"
curl -s "http://localhost:3000/orgs/<ORG>/recordings/<RID>/access-log" -H "Authorization: Bearer <ADMIN_TOKEN>"

# Verify integrity (re-hash vs contentHash)
curl -s -X POST "http://localhost:3000/orgs/<ORG>/recordings/<RID>/verify" -H "Authorization: Bearer <ADMIN_TOKEN>"
# → { "integrityOk": true, "verifiedAt": "..." }   (mismatch → recording.integrity_mismatch)
```

Observe the `/session` push event `recording_state` by connecting a socket.io client to
`/session` with a token (when `SESSION_REALTIME_ENABLED=true`) — see
[contracts/recording-realtime.md](./contracts/recording-realtime.md).

### Retention + legal hold (server-authoritative, idempotent)

```bash
# In a test (preferred): bind RecordingRetentionPolicyPort to a stub returning a SHORT
# window (or legalHold:true), finalize a recording with the meeting ended, then invoke
# the sweeper directly (no @Cron wait) and assert exactly-once delete + record survival:
#   await sweeper.sweepDueRecordings();   // media deleted; Recording → DELETED_BY_RETENTION
#   await sweeper.sweepDueRecordings();   // idempotent no-op (no double-delete, no error)
# Legal hold: with legalHold:true the due recording is SKIPPED (recording.legal_hold_suppressed);
# lift the hold → next sweep deletes it (the hold delays, never cancels).
```

## 6. Exercise the UI (mocked media)

`pnpm --filter @repo/web dev`, join a room as host. The room
(`pages/session/room.tsx`) shows a **record toggle** (host-only, keyboard-operable) with
a **consent-prompt** flow, and an **always-visible recording indicator**
(`recording-indicator.tsx`) — a recording-dot **icon + the text "Recording"** (non-color
cue) in an `aria-live` region — that appears for **all** participants when recording is
active (incl. a participant who joins mid-recording) and clears on stop. With no live SFU
the recorded media is mocked; the indicator + control state is real (TanStack Query + the
session socket invalidation).

`pnpm --filter @repo/admin dev` → the **recording library** (`pages/recordings/`) lists
the org's recordings with lifecycle facts + status, opens a per-recording **access log**
(who viewed/downloaded, when), offers role-gated playback/download via signed URLs, and
shows an auditor a **read-only** view (no write controls; restricted content gated).

---

## 7. Test matrix (Vitest) — acceptance criteria coverage

API black-box specs under `apps/api/test/` (booted Nest app via `test/helpers.ts`; SFU
**egress** mocked at `MediaServerPort` returning a deterministic byte buffer; object
store bound to the **filesystem-fallback** adapter at a temp dir; realtime overridden with
the recording `SessionRealtimePort`; consent-gate / retention-policy / template ports
bound to stubs). Critical paths carry **negative** tests (Article XV — recording is a
highest-coverage critical path).

| Spec | Proves | SC / FR |
|---|---|---|
| `us1-recording-lifecycle.spec.ts` | Host start (consent satisfied) → `ACTIVE` + indicator broadcast to ALL (incl. a mid-recording joiner reading current state) + `recording.started`; stop → `FINALIZED` + indicator cleared + media stored (filesystem-fallback) + `recording.stopped`/`finalized`; multi-segment start/stop produces distinct `Recording` rows. | SC-001, FR-001/FR-002/FR-003/FR-004/FR-010 |
| `us2-recording-consent-gate.spec.ts` | Gate **not satisfied** (stub) → start blocked, no capture, host told why, `recording.consent_decision` (BLOCKED) + `recording.start_denied` recorded; gate **satisfied** (safe default) → starts; the consent notice/key is surfaced; the gate outcome is always recorded. | SC-002, FR-006/FR-007/FR-008 |
| `us3-recording-access.spec.ts` | Permitted user → signed/expiring/single-recording URL issued + `recording.access_url_issued`; use → `recording.viewed`/`downloaded`; **non-permitted → 403** + `recording.access_denied` (no URL, no media); **expired** URL grants nothing; **scope** — a URL for one recording does not reach another / cross-org. | SC-004, FR-011/FR-012/FR-013 |
| `recording-access-bypass.spec.ts` | **Control-plane access enforcement**: the serve endpoint re-verifies the signed token; a forged/expired/cross-recording/cross-org token presented **directly** is refused server-side + recorded; a direct issue/serve call by a non-permitted client is refused (UI-bypass impossible). | SC-004/SC-010, FR-011/FR-012/FR-023 |
| `us4-recording-integrity.spec.ts` | `contentHash` computed at finalize + recorded; re-hash of an **unaltered** file verifies (match); an **altered/replaced** stored file is detected (mismatch flagged + `recording.integrity_mismatch` + serve refused); metadata/records **cannot be edited/deleted** through the app (append-only). | SC-005, FR-015/FR-016/FR-017/FR-018 |
| `us5-recording-retention.spec.ts` | A recording past its retention window has its media deleted server-authoritatively + `recording.retention_deleted`; the sweep is **idempotent** (re-run/overlap/missed-tick never double-deletes/errors/resurrects; missed tick recovers); a **safe per-vertical default** applies when no policy configured; the record/`contentHash`/custody **survive** media deletion. | SC-007/SC-009, FR-019/FR-020/FR-022 |
| `us5-recording-legal-hold.spec.ts` | While a **legal hold** is in effect a due deletion is **suppressed** (media preserved) + `recording.legal_hold_suppressed`; when the hold is **lifted** and past retention the recording is deleted on the next run (hold delays, never cancels); suppression + eventual deletion both recorded. | SC-008, FR-021 |
| `us6-recording-library.spec.ts` | Admin lists the org's recordings (lifecycle facts + status) + opens a recording's **access log** (every issuance + use: who/action/when); admin plays/downloads via signed URL (logged); a `DELETED_BY_RETENTION` recording shows deleted with custody intact; **auditor** read-only (writes blocked, restricted content gated). | SC-011, FR-014 |
| `us7-recording-authz.spec.ts` | Default-deny: a non-host start/stop → 403 + recorded; a non-permitted access → 403 + recorded; the host/admin succeed; **auditor blocked from every write**; enforced **server-side** (direct invocation refused). | SC-010, FR-001/FR-011/FR-023 |
| `recording-resilience.spec.ts` | Host disconnect / session-end while `ACTIVE` → server-authoritative finalize/stop (no phantom indicator; indicator resolves for all) + `recording.stopped` (reason); an **egress/finalize failure** marks the recording `FAILED` (never a silent success) + `recording.failed`. | SC-013, FR-005 |
| `recording-tenant-isolation.spec.ts` | No recording / media / access URL / access log / retention state / record of one org is visible or actionable by another across **every** surface (control, access, serve, library, access-log); a HOST/admin cannot act on another org's recording; the storage key + signed URL are org-scoped. | SC-012, FR-025 |
| `recording-template-seam.spec.ts` | Record-by-default / playback audience / retention default / consent-notice content come from the template-policy stub (safe defaults when none); the underlying model is identical across verticals; even a record-by-default still surfaces the indicator + consent flow. | SC-015, FR-027 |

Web/admin specs (`pages/session/recording.test.tsx`, `pages/recordings/recordings.test.tsx`,
RTL + MSW; the `recording_state` socket push mocked at the session-socket hook): the
indicator appears for **all** participants incl. a late joiner and clears on stop; the
record toggle is keyboard-operable + the indicator has a **non-color cue** and is
**announced** to assistive technology (WCAG 2.2 AA); the consent prompt + all recording
strings are i18n keys (en + hi) (SC-014); the admin library + access log render and call
the generated client; an auditor view is read-only; no cross-org recordings appear; **no
transcript/search/clip affordance is present** (SC-016).

---

## 8. What you should NOT see (boundaries)

- **No silent capture** — the indicator is shown to ALL whenever `recordingActive` is true
  and is never suppressed (FR-002). Recording cannot start without the indicator broadcast
  (the same committed transition).
- **No recording without the consent gate** — a *not-satisfied* gate blocks the start
  (FR-006); the safe default surfaces the notice and allows (012 hardens later).
- **No media bytes in Postgres** — only metadata + storage references + access/custody
  records; the bytes live in the object store (filesystem-fallback in dev) and are
  **encrypted at rest** (the on-disk file is not plaintext).
- **No media access without authorization + a signed URL** — default-deny at the control
  plane; the serve endpoint re-verifies the token; expired/forged/cross-scope refused.
- **No retention decision by a client** — deletion is server-authoritative, idempotent,
  and honors legal hold; the media goes, the record/`contentHash`/custody stay.
- **No transcript / search / clip** — V2, not built (FR-029/SC-016); only the metadata
  accommodation (open enum + future-FK).
- **No second socket namespace** — the indicator rides the existing `/session` gateway
  (one new push event).
- **No new live external dependency** — no live SFU, no live cloud storage, no live
  consent service; all behind ports with safe defaults / mocks.
