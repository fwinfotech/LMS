# Phase 0 Research: Recording & Playback (feature 008)

Decisions resolving the spec's clarify-focus list (C1–C4) and the
feature-specific standing-decision / integration questions, each with rationale and
the alternatives considered. Every decision is wired to the agreed stack (§1 of
spec-kit-prompts.md), the constitution (Articles I–XX), the standing decisions, and
the established seams from features 001–007. The clarify-focus answers were already
recorded in the spec's **Clarifications** section (C1–C8) during autonomous specify;
this file is the plan-level engineering resolution (the *how*) for each.

Format per item: **Decision · Rationale · Alternatives considered.**

---

## C1 — Consent model: per-participant acceptance vs notice-only; decline behavior (coordinate with 012)

**Decision.** Recording start is **gated on a `ConsentGatePort`** (owned by 012,
consumed here). At MVP/V1 the recording-consent **prompt is surfaced** to participants
when recording is about to start, and the gate's default binding
(`AllowAfterNoticeConsentGateAdapter`) returns the safe verdict **notice-shown /
allowed** so recording is exercisable now. The start flow **consults the gate and
records its outcome** (the gate decision, acting host, timestamp, correlation id) on
every attempt; when the gate says **not satisfied**, recording does **not** start, the
host is told why (`403 CONSENT_NOT_SATISFIED`), and the blocked start is recorded — no
capture occurs. When 012 is present and its policy says a decliner must be **excluded**
or recording must be **blocked/held**, this feature **honors that verdict** rather than
overriding it. The port returns a verdict shape rich enough for 012 to harden it later:
`{ outcome: 'ALLOWED' | 'BLOCKED' | 'HOLD', noticeKey, perParticipant?: {...} }` —
this feature acts on `outcome` and surfaces `noticeKey`; the per-participant detail is
012's to populate.

**Rationale.** Feature-specific standing decision ("CONSENT GATE owned by 012 (not
built): consume a ConsentGatePort — safe default = notice-shown/allowed so recording is
exercisable in dev, 012 later HARDENS it to real per-participant consent enforcement …
the indicator + consent-prompt flow exist now, real gating lands with 012") + the
strict numeric build order (012 is higher-numbered ⇒ depend on a port with a safe
default, record the seam). Articles IV/VIII (consent precedes capture) are preserved
because the gate is **honored through the owning feature** rather than re-implemented;
the safe default keeps the feature exercisable in dev while making the hardening point
explicit and testable (a test flips the stub to "not satisfied" and asserts the block +
record). This mirrors 007's `ConsentInheritancePort` / 005's `ShareRecordingPort`
consent half — both defer real consent to 012 behind a non-weakening default.

**Alternatives considered.** (a) *Build real per-participant consent here* — rejected:
012 owns consent content/versioning/per-participant capture/enforcement (build-order
violation; would duplicate and later conflict). (b) *No consent gate at MVP, add later*
— rejected: the consent-prompt + gate-check flow is part of the recording MVP intent
and a critical path (Articles IV/VIII, US2); a recording feature that captures with no
consent seam is exactly the harm the product prevents. (c) *Hard-code "decline blocks"*
— rejected: the decline behavior (block / hold / exclude) is 012's policy; hard-coding
it here would override the owning feature.

---

## C2 — Storage: in-region cloud vs local; encryption at rest/in transit; key custody

**Decision.** Recordings are stored behind an **`ObjectStoragePort`** — an
**S3-compatible adapter targeting AWS Mumbai in production** and a **local
filesystem-fallback adapter for dev/tests** (`FilesystemObjectStorageAdapter`, the
**default** binding; writes under `RECORDING_STORAGE_DIR`). The object **key** is
**org-namespaced** (`org/<organizationId>/recording/<recordingId>/<segment>`) so a key
can never address another org's media and tenant isolation holds at the storage layer.
The stored bytes are **encrypted at rest**: the filesystem adapter encrypts with
**AES-256-GCM** using a key from `RECORDING_ENC_KEY` (the same base64-32-byte env
pattern as `MFA_ENC_KEY`), writing `iv | authTag | ciphertext`; the S3 adapter uses
SSE (in-region managed keys) in prod. Transport is encrypted (the SFU egress writes
over TLS to the store; the API serves over HTTPS). The recording **never leaves the
region** (DPDP). The port exposes `put(key, bytes) / get(key) / delete(key) /
exists(key)` and returns a **storage reference** persisted on the `Recording`
(`storageKey` + `storageBackend`), never the raw bytes in Postgres. The egress
*produces* the bytes (via the media-server egress seam, C5) and the API *finalizes*
them into the store (compute `contentHash` over the plaintext bytes, then `put`).

**Rationale.** Feature-specific standing decision ("an in-region (Mumbai) object store
behind an ObjectStoragePort: S3-compatible adapter in prod, FILESYSTEM-fallback adapter
for dev/tests (no live S3 tonight). Encrypted at rest") + Article IV (DPDP residency,
in-region, encryption) + the standing decision that external services sit behind
ports/adapters mocked in tests. The filesystem fallback keeps the quality gates green
with **no live cloud dependency**, and — because it writes **real encrypted files** —
lets the integrity test (C3) re-hash actual stored bytes and the encrypted-at-rest test
assert the on-disk bytes are not plaintext. The `MFA_ENC_KEY` precedent gives a proven
key-handling shape (base64-32, redacted in logs). Org-namespacing the key reuses the
004 SFU room-name namespacing principle.

**Alternatives considered.** (a) *Managed out-of-region store (e.g. a US bucket)* —
rejected: DPDP residency (Article IV) requires in-region. (b) *Store media bytes in
Postgres (bytea)* — rejected: recordings are large media artifacts; the DB holds
metadata + references only (data-model). (c) *No encryption at rest in dev* — rejected:
encrypted-at-rest is an observable behavior the spec asserts (SC-003) and the
filesystem adapter can encrypt cheaply; testing it in dev prevents a prod-only gap. (d)
*Client-held keys* — rejected: in-region managed encryption is the DPDP-aligned custody;
the spec asserts encrypted/in-region as behavior, not a particular KMS, leaving the
concrete mechanism to the prod adapter.

---

## C3 — What "tamper-resistant metadata" must prove (file hash, chain-of-custody) + where it lives (audit log 009)

**Decision.** Tamper-resistance = a **`contentHash` (SHA-256) of the stored media
computed at finalization** plus **every lifecycle and access event written to the
tamper-evident audit trail**, enabling (i) **integrity verification** — re-hash the
stored file and compare to the recorded `contentHash` (`recording-integrity.service.ts`):
an unaltered recording matches; an altered/replaced file mismatches and is **flagged +
recorded** (`recording.integrity_mismatch`) and not silently served — and (ii)
**chain-of-custody** — creation → each access (issue + use) → deletion reconstructed in
order from the append-only `RecordingLifecycleEvent` + `RecordingAccessEvent` rows. The
`contentHash` is computed with Node's built-in `crypto.createHash('sha256')` over the
**plaintext** media bytes (so re-hash compares plaintext, independent of the at-rest
encryption). The hash + lifecycle/access events are **emitted through the single
`AuditRecorder` port** (the recorded Article XIV exception inherited from 001) so none
is lost before 009; once 009's hash-chained store + verification routine land, these
records **flow into it unchanged** (the chain protects them) and 009 adds the BEFORE
UPDATE/DELETE triggers that DB-harden the append-only rows. The metadata/records are
**append-only by service convention now** (no code path mutates a finalized recording's
`contentHash`/lifecycle fields and no application endpoint edits or deletes a
`Recording` integrity field / `RecordingLifecycleEvent` / `RecordingAccessEvent` — the
append-only guarantee is the *absence* of a mutation path, DB-hardened by feature 009's
BEFORE UPDATE/DELETE triggers later).

**Rationale.** Feature-specific standing decision ("contentHash + every lifecycle/access
event written to the audit trail (AuditPort) for tamper-evidence + chain-of-custody") +
Article XIV (append-only, hash-chained, independent audit log; recording among the
events) + the build-order rule (009 owns the hash-chain + the verification routine;
this feature provides the `contentHash` the chain protects and emits through the
inherited port now — mirroring 002–007). Article XV requires the integrity/tamper path
to be tested. SHA-256 via built-in `crypto` adds no dependency. Hashing plaintext (not
ciphertext) means integrity verification is stable across key rotation / adapter
choice.

**Alternatives considered.** (a) *Hash the ciphertext* — rejected: ties integrity to
the at-rest key/adapter; plaintext-hash is portable and is what "the recording's
content is unaltered" means. (b) *Build the hash-chain here* — rejected: 009 owns the
hash-chained store + verification (build-order); this feature provides the per-recording
`contentHash` and the lifecycle/access events. (c) *Store integrity proof only on the
`Recording` row, not the audit trail* — rejected: the spec requires the events flow into
the tamper-evident trail (the row alone is mutable until 009's triggers; the audit
emission is the durable proof and survives media deletion, FR-022).

---

## C4 — Retention defaults per vertical + legal-hold override

**Decision.** Each recording is governed by an org-configurable **retention policy**
whose value comes from 014 via a **`RecordingRetentionPolicyPort`** seam, with a **safe
per-vertical default** (`DefaultRecordingRetentionPolicyAdapter`): the tombstone/delete-
after time = **meeting-end + a per-vertical default window** (env-driven —
`RECORDING_RETENTION_DEFAULT_DAYS`, with a per-vertical override map; shorter for
therapy, longer for education), and **no legal hold**. The port mirrors 006's
`RetentionPolicyPort` **exactly**: it returns `{ retainUntil: Date | null; legalHold:
boolean }` and the module exposes the same pure helpers `computeRecordingRetentionDueAt`
(meeting live ⇒ `null`, never due) and `isRecordingRetentionDue` (due iff
`FINALIZED` AND `retentionDueAt` set + in the past AND NOT `legalHold`). Deletion is
**server-authoritative, scheduled, idempotent** (`recording-retention.sweeper.ts`,
mirroring `chat-retention.sweeper.ts`): a `@Cron(EVERY_*)` claim of due recordings with
`FOR UPDATE SKIP LOCKED` in bounded batches, each deleted via a SHARED guarded primitive
(`recording-access.service`/`recording.service` `deleteMedia(recordingId)`) →
exactly-once; a re-run/overlapping/missed tick never double-deletes, errors, or
resurrects media, and a missed tick recovers on the next run. The **legal-hold flag
suppresses** deletion (the claim predicate excludes `legalHold=true` rows); when the
hold is lifted and the recording is past retention it becomes eligible again on the next
run (the hold **delays, never cancels**). After deletion the **record/`contentHash`/
custody survive** (the media is gone; the `Recording` flips to
`DELETED_BY_RETENTION`, `storageKey` cleared, and a `recording.retention_deleted` event
is recorded — the proof it existed remains). The retention `retentionDueAt` is set when
the meeting ends (computed via the helper), so a live meeting's recording is never due.

**Rationale.** Feature-specific standing decision ("Retention = server-authoritative
scheduled deletion (Article X) honoring legal-hold, idempotent") + Articles IX
(retention by policy; defaults favor shortest defensible retention; legal hold overrides
deletion and is audited) and X (server-authoritative, idempotent, bucketed by due-time,
missed-tick recoverable). Reusing 006's exact port + sweeper shape means the proven
idempotent claim pattern (`SKIP LOCKED` + a shared guarded primitive returning a
`changed` flag) is inherited, not re-invented, and 014 replaces the binding without an
interface change. Per-vertical defaults satisfy Article II without hard-coding policy
here.

**Alternatives considered.** (a) *A single global default window* — rejected: Article II
niche-awareness (therapy vs education differ); a per-vertical default map (overridable by
014) matches the spec. (b) *Hard-delete the `Recording` row on retention* — rejected:
FR-022 requires the record/`contentHash`/custody survive media deletion (status flips to
`DELETED_BY_RETENTION`; only the media bytes go). (c) *Client- or cron-on-the-box
deletion* — rejected: Article X — server-authoritative, idempotent, missed-tick
recoverable; clients never decide retention. (d) *BullMQ now* — deferred: the standing
decision is `@nestjs/schedule` + `FOR UPDATE SKIP LOCKED` until scale demands BullMQ
(the 002/006/007 precedent); the sweeper is structured so a BullMQ swap is a transport
change, not a logic change.

---

## C5 — Boundary with feature 004 (room / media plane) and the production of the recording

**Decision.** The recording is **produced by 004's media-server egress/capture
capability via the `MediaServerPort`**, **extended** with an egress sub-capability:
`startEgress({ roomName, recordingId }) → { egressHandle }` and `stopEgress({
egressHandle }) → { storageBytes | storageHandle, durationMs }`. The default
`LocalLiveKitAdapter` gains a **non-connecting** egress implementation (returns a
deterministic handle on start and, on stop, a deterministic byte buffer + duration —
**no live SFU, no network**), exactly as its `mintToken` computes locally and never
connects. The **recording indicator** is broadcast over **004's real-time `/session`
control channel** — the `SessionRealtimePort` (imported from `MediaModule`) gains ONE
push method `recordingState(meetingId, delta)`; the `MediaSession.recordingActive`
boolean **004 reserved** is the room-level truth this feature now **drives** (set true
on start / false on stop, broadcast on change and on (re)subscribe so a late joiner
sees it). This feature is the **control plane** (whether recording may start, start/stop,
indicator lifecycle, metadata registration, access-URL issuance, retention) and treats
004 as a consumed seam — it does **not** re-define the room's A/V, devices,
reconnect/degradation, roster, modes, or the base media credential. At MVP recording
captures the **main room** as the media service composes it (a screen-share track is
included only as the egress config composes it, 005); per-breakout recording (007) is
007's when it applies. **No live media server runs tonight** — the egress default does
not connect; tests mock at the `MediaServerPort` boundary.

**Rationale.** Blueprint dependency (008 depends on 004) + the feature-specific standing
decision ("Recording produced by the SFU egress capability via the 004 MediaServerPort")
+ 004's spec explicitly reserving the recording-indicator seam ("When recording lands,
the recording indicator surfaces in this room via a seam" and the
`recordingActive` RESERVED column). Reusing the exported `SESSION_REALTIME_PORT` and
`MEDIA_SERVER_PORT` (both already in `MediaModule`'s `exports`) keeps the control surface
coherent and avoids a second gateway / second SFU adapter — the same way 006 reuses the
gateway and 007 reuses the media-server port. Extending `MediaServerPort` (rather than a
brand-new port) keeps the SFU integration in one place so no caller can over-grant.

**Alternatives considered.** (a) *A separate egress port unrelated to `MediaServerPort`*
— rejected: the egress is the same SFU; one seam, one adapter (the 007 precedent of
injecting the exported `MEDIA_SERVER_PORT`). (b) *Make recording an extension INSIDE
`MediaModule` (like 005)* — rejected: recording is its own control plane (consent,
storage, access URLs, retention) with no shared mutable room state beyond the
`recordingActive` flag; a **sibling** module (like 006/007) keeps `MediaModule`
focused and the recording concern cohesive. (c) *Drive the indicator from a new
recording-only socket channel* — rejected: the indicator must reach the same room
participants 004 already serves; reuse the `/session` gateway (no new channel, no new
client subscription).

---

## C6 — Audit vs telemetry for recording actions, and the audit/timeline seams (009/013)

**Decision.** **All recording lifecycle and access actions are audit events** — start,
stop (+ reason), consent-gate decision, access-URL issuance, access use (view\|download),
retention deletion, legal-hold suppression, integrity mismatch, and **denials of
unauthorized record/access attempts** — emitted through the single `AuditRecorder` port
(001) under a new `RECORDING_ACTIONS` catalog, with the durable hash-chained store
**owned by 009** and session-timeline placement **owned by 013**. **There is no
high-frequency per-viewer telemetry analogue here**: unlike 004–007 (which split audit
vs per-viewer telemetry — quality, pin, layout), every recording access has evidentiary
value, so **access is audited, not telemetry**. Each audited action is written in the
**same handler** as its `RecordingLifecycleEvent`/`RecordingAccessEvent` row, sharing the
`correlationId`; the rows carry the timeline data 013 needs.

**Rationale.** Blueprint ("Log who started/stopped each recording"; "Recording-access
audit trail (who viewed/downloaded, when)") + Article XIV (security/compliance events
audited — recording is a highest-coverage critical path, Article XV) + the build-order
rule (emit through the inherited port now; provide timeline data for 013). The
audit-vs-telemetry split that 004–007 used does not apply to access because access is
inherently trust-relevant.

**Alternatives considered.** (a) *Treat playback "view" as telemetry* — rejected: who
viewed a recording and when is exactly the access-audit guarantee (FR-013, US3/US6);
it must be in the tamper-evident trail. (b) *Only audit issuance, not use* — rejected:
the spec requires both the issuance and the use be recorded (a URL issued but unused vs
used are different custody facts). (c) *A separate recording-audit store* — rejected:
Article XIV mandates the single tamper-evident trail (009); emit through the one port.

---

## C7 — Control-plane (default-deny) enforcement of who may record and who may access

**Decision.** The **right to start/stop a recording and to access a recording is
enforced at the control plane / data-access layer** (default-deny), so neither can be
bypassed by a client. **Record start/stop**: the public `/session` recording controller
re-checks the host signal server-side (the 002 `meeting_host` token / resolved role) —
only the host/practitioner (or an explicitly permitted role) may start/stop; a
participant/guest attempt is refused (`403 RECORDING_NOT_PERMITTED`) with no state change
and **recorded** (`recording.start_denied` / `recording.stop_denied`). **Access**: the
access controller authorizes the caller against the recording's audience (the recording
host, admins, explicitly granted roles) before issuing any URL; a non-permitted caller
is refused (`403 RECORDING_ACCESS_DENIED`) — **no URL issued, no media served** — and
**recorded** (`recording.access_denied`). The **signed media-serving endpoint** the URL
points at **re-verifies** the signed token server-side on every fetch (recording id +
capability + org + expiry), so a forged/expired/cross-recording/cross-org URL is refused
server-side even if a client presents it directly. **Auditors are strictly read-only**:
every auditor write (start/stop/delete/grant) is blocked (Article VI) — the admin
library read is `@OrgScoped` + a read permission; there is no auditor write path.

**Rationale.** Articles I and VI (security by default; default-deny enforced at the
authorization layer, not the client — the same principle 001/004/005 applied to RBAC,
the media credential, and share-publish authorization). A UI-only restriction is
trivially bypassable and is insufficient for recordings, the most sensitive artifact the
product handles; control-plane enforcement makes "only the right person records / only
the right person sees it" real. Article XV requires the negative/bypass paths to be
tested (a direct invocation of start/stop/access/serve is refused + recorded).

**Alternatives considered.** (a) *Hide the record/access controls in the UI only* —
rejected: not real authorization (Articles I/VI; trivially bypassed). (b) *Issue
long-lived access URLs* — rejected: the URL must be time-limited + single-recording-
scoped and cannot grant open/cross access (FR-012); a fresh access after expiry is
re-authorized + re-logged. (c) *Sign the URL but don't re-verify on serve* — rejected:
the serve endpoint must re-verify server-side so a tampered/expired token is refused at
fetch time (defense at the point media would be served).

---

## C8 — Transcript / searchable playback / clipping (V2) scope

**Decision.** **Transcript generation, searchable playback, and clipping are V2 and NOT
built.** The recording **metadata is designed to accommodate** a later
transcript/derived-asset association **without reshaping** the recording/access/retention
model: the `RecordingLifecycleEventType` enum is **open** (a future `TRANSCRIPT_ATTACHED`
event type adds additively, exactly as 005's `ScreenShareEventType` / 006's
`ChatModerationEventType` reserved V2 event types), and a future `RecordingDerivedAsset`
table can FK to `Recording` (`recordingId`) + reuse the same `ObjectStoragePort` /
access-URL / retention machinery — no change to `Recording`/`RecordingAccessGrant`/
`RecordingAccessEvent`. **No transcript/search/clip surface ships** at MVP/V1 (no
affordance present).

**Rationale.** Blueprint phasing ("Transcript/search/clip = V2", "design metadata to
accommodate transcripts without migration churn") + Article V (workflow over bloat — a
partial transcript surface adds risk without value) + Article XII (no half-built/
ambiguous behavior ships). Designing the seam now satisfies "design for, do not build"
while leaving the V2 behavior unbuilt; the open-enum + future-FK pattern is the proven
005/006/007 extensibility shape.

**Alternatives considered.** (a) *Ship a stub transcript surface* — rejected: a partial/
broken transcript surface violates Articles V/XII. (b) *Model a `Transcript` table now*
— rejected: "design metadata to accommodate, do not build" — the open enum + the
documented future-FK is the accommodation; building the table now is scope creep.

---

## Integration patterns (feature-specific standing-decision resolutions)

### IP-1 — The egress sub-capability on the media seam

`MediaServerPort` gains `startEgress` / `stopEgress` (above, C5). The grant→capability
discipline is preserved: egress is a server-initiated SFU action (not a participant
credential), authorized at the control plane before `startEgress` is called. The default
adapter never connects (deterministic handle + byte buffer), so the egress path is fully
exercised in tests without an SFU. The egress is **asynchronous-tolerant**: `stopEgress`
returns the finalized bytes (or a handle the API fetches); finalization (hash + `put`)
runs after stop, off the request path, and a failure marks the recording
`FAILED`/incomplete (never a silent success — Edge Cases, SC-013).

### IP-2 — The object-storage port + filesystem fallback + encrypt-at-rest

`ObjectStoragePort` (`put`/`get`/`delete`/`exists`) with `FilesystemObjectStorageAdapter`
default (AES-256-GCM at rest, org-namespaced key — C2). The S3-compatible (Mumbai)
adapter is the prod binding behind the same port, not built tonight. Tests point the
filesystem adapter at a temp dir and assert encrypted-at-rest (on-disk bytes ≠ plaintext)
+ re-hash integrity against real files + delete removes the bytes while the record
survives.

### IP-3 — The `contentHash` compute + verify routine

At finalization: `contentHash = sha256(plaintextBytes)` (built-in `crypto`), stored on
`Recording.contentHash` + carried on the `recording.finalized` audit event.
`recording-integrity.service.verify(recordingId)` re-reads + decrypts the stored media,
re-hashes, compares: match ⇒ ok; mismatch ⇒ flag (`Recording.integrityVerifiedAt` +
a mismatch marker) + record `recording.integrity_mismatch` + refuse to serve where
integrity is required (Edge Cases). Plaintext-hash makes verification stable across the
at-rest encryption (C3).

### IP-4 — One-active-recording guarded pointer (concurrency)

To resolve concurrent co-host start/stop deterministically (Article XII, Edge Cases): the
room's **active recording** is a guarded pointer — `MediaSession.activeRecordingId`
(added additively, `@unique`, like 005's `ScreenShareState.activeShareEventId`). A start
is a guarded compare-and-set: if the pointer is already set (a recording is active for
this session segment) a second concurrent start is a no-op/`409`, so two simultaneous
starts converge to a **single** active recording; start→stop→start produces **distinct
segments** (each its own `Recording` row, FR-004). Stop clears the pointer. This keeps
"is it recording?" unambiguous and the indicator state convergent for all participants.

### IP-5 — Retention sweep mirroring 006

`recording-retention.sweeper.ts` is a near-copy of `chat-retention.sweeper.ts`: env-gated
`@Cron`, `FOR UPDATE SKIP LOCKED` claim of due `FINALIZED` recordings (NOT `legalHold`),
a shared guarded `deleteMedia` primitive returning `changed` (idempotent no-op if already
deleted), a `recording.retention_deleted` audit event per delete, an indicator/library
cache signal, and a per-run heartbeat log; exposes `sweepDueRecordings()` for direct test
invocation (no `@Cron` wait). The legal-hold suppression is the claim predicate; the
missed-tick recovery is the next claim (Article X).

### IP-6 — Resolve-on-disconnect / session-end (no phantom indicator)

When the host disconnects or the session ends while recording is active, the recording is
**finalized/stopped server-authoritatively** (the 004 `SessionReconcileSweeper` /
session-end path signals this feature to stop the active recording for the session),
the indicator **resolves for all participants** (broadcast `recordingActive=false`), and
the stop + reason (`HOST_DISCONNECT` / `SESSION_ENDED`) is recorded — never an indefinite
phantom "recording" indicator with no capture. An egress failure mid-recording marks the
recording `FAILED`/incomplete and resolves the indicator (SC-013).

### IP-7 — Signed access URL reusing the existing token key

The signed, expiring, role-scoped access URL is an **HS256 JWT minted with the existing
`TokenService`/`jose` key** (the 002 join-link / 004 media-credential pattern — no new
crypto, no new key). Claims: `recordingId`, `capability` (view\|download),
`organizationId`, `iat`/`exp` (`RECORDING_ACCESS_URL_TTL_SEC`). The URL is a GET to the
API's signed media-serving endpoint carrying the token; the serve endpoint **re-verifies**
the claims server-side every fetch (C7). A `RecordingAccessGrant` row records the
issuance; a `RecordingAccessEvent` records the issuance and each use. The token is
**redacted in logs** (Article XIII), like the media credential.

### IP-8 — The 005/007 recording-seam stub→real replacement (owned capability)

This feature **owns** recording, so the 004-reserved `MediaSession.recordingActive` and
the 005 `ShareRecordingPort` / 007 `RecordingInheritancePort` recording reads become
**real**: this feature drives `recordingActive` and (in a follow-up wiring) the 005/007
adapters read the live `Recording`/`recordingActive` for the room, with a test proving
005 (share state) and 007 (breakout inheritance) observe the real recording posture. The
**consent** halves (005's `ShareRecordingPort` consent, 007's `ConsentInheritancePort`)
stay 012's — this feature owns recording, not consent. This is the 004→008
stub→real replacement (analogous to 004 replacing 003's `droppedAt` stub).

---

## Cross-cutting resolutions (constitution)

- **Accessibility (WCAG 2.2 AA).** The record toggle is keyboard-operable; the "recording
  is active" indication uses a **non-color cue** (a recording-dot **icon + the text
  "Recording"**, not color alone) and is **announced to assistive technology**
  (`aria-live="polite"` region flips on start/stop); the consent prompt + access surfaces
  meet AA (FR-028/SC-014). Asserted in the web RTL tests.
- **i18n (Hindi + regional).** All participant-facing recording strings — the indicator
  label, the consent prompt, the access/"deleted by retention"/denial messages — are
  `session.recording.*` keys in `en.ts` + `hi.ts`; the consent-notice content is a
  template-supplied key (011 seam) with a safe generic default. No hard-coded strings
  (FR-027).
- **Default-deny.** Every ambiguous record/access permission resolves to **denial plus an
  audit event** (Article VI cross-cutting) — the record/stop/access/serve surfaces all
  default-deny and record the denial.
- **Observability.** The `x-correlation-id` flows to the audit event, the
  lifecycle/access row, and the indicator delta; structured Pino with the signed URL /
  storage credentials / token redacted (Article XIII).
