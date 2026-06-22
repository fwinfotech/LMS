# Phase 0 Research: Audio/Video Session Experience

Feature `004-av-session`. This document resolves every item on the feature's
clarify-focus list and every integration/dependency unknown surfaced in the
Technical Context, each as **Decision / Rationale / Alternatives considered**.
Autonomous-mode note: items the prompt pack would "ask the user" are resolved
here from the spec's recorded Clarifications (C1–C9), the constitution, and the
standing decisions; the resolutions are also reflected in spec.md and plan.md.

Codebase facts confirmed by inspection (the seams this plan builds on):

- 003 already exposes the media handoff: `MediaHandoffDto { meetingId,
  occurrenceId, admittedAt }` on `ArrivalSelfDto`, built by `toMediaHandoff()`
  in `apps/api/src/lobby/lobby.mappers.ts` only when a `LobbyArrival` is
  `ADMITTED`.
- 003 already reserved `LobbyArrival.droppedAt` ("admitted participant lost
  connection (enables fast-path, C3)") and its `tryReadmission()` keys off it —
  but no code sets it yet. **004 owns setting it.**
- 003's `LobbyGateway` (`apps/api/src/lobby/lobby.gateway.ts`) is the push-only
  socket.io pattern to mirror; it doubles as the default `LobbyRealtimePort`
  adapter, self-disables via `LOBBY_REALTIME_ENABLED`, and resolves handshake
  auth via `TokenService` exactly like the HTTP guards.
- `TokenService` (`apps/api/src/auth/token.service.ts`) mints `meeting_host` /
  `meeting_participant` / `guest_session` JWTs with a `purpose` discipline.
- `AuditRecorder` (`@Global() AuditModule`) is the recording interface;
  `apps/api/src/audit/lobby-events.ts` is the typed-event-constructor pattern.
  The recorder's `KNOWN_ACTIONS` allowlist must include any new action catalog.
- Capacity precedent: `room-capacity.port.ts` (003) and `plan-limits.port.ts`
  (002) both return `null` by default = unbounded.

---

## R1 — Media transport / SFU choice (clarify-focus #1; spec C1) — **blocks 005/007/008**

**Decision.** Real-time media uses a **self-hosted, in-region (AWS Mumbai)
LiveKit** WebRTC SFU, integrated behind a **`MediaServerPort`** abstraction.
NestJS is the **control plane** only: it mints **short-lived, role-scoped LiveKit
access tokens** via **`livekit-server-sdk`** (pure JS, server-side) and is
authoritative for room mode + the mute/camera roster. Participants' browsers
connect their media **directly** to the SFU using **`livekit-client`**.
**No live SFU runs in dev/tests tonight**: the default `LocalLiveKitAdapter`
computes a signed token locally (the SDK's `AccessToken`) and never opens a
connection; production supplies a live `LIVEKIT_URL` + API key/secret via env.

**Rationale.** Feature-specific standing decision ("SFU = LiveKit self-hosted
in-region, integrated via an adapter behind a MediaServerPort; NestJS is the
control plane minting short-lived role-scoped tokens after admission") +
constitution Article IV (DPDP residency: media must stay in-region). LiveKit's
server SDK is pure JS so it adds no native build (respects the pnpm
`allowBuilds` constraint) and its access-token model maps cleanly to role-scoped
grants (`roomJoin`, `canPublish`, `canSubscribe`, `canPublishData`), which is
exactly what role-scoped media access (FR-024) needs. The port keeps the SFU at
arm's length so 005/007/008 attach without reshaping it, and so the gates need no
running media server.

**Alternatives considered.**
- *Managed cloud SFU (LiveKit Cloud / Twilio / Agora / Daily / Zoom SDK):*
  rejected — out-of-region media processing breaks DPDP residency (Article IV)
  and couples cost/limits to a third party. C1 records the managed option as
  rejected for residency.
- *mediasoup:* a powerful low-level SFU library, but it pushes routing/worker
  management and TURN orchestration into our process — more surface for a small
  team and no token model out of the box. Rejected for delivery focus (Article
  V); revisitable behind the same port.
- *Janus:* mature but C-based with a plugin/JSON-API model that is heavier to
  operate than LiveKit's batteries-included server + SDKs. Rejected for
  operability.
- *Building WebRTC SFU from scratch:* out of scope and a non-differentiator
  (Article V) — the spec explicitly does not build media from scratch.

---

## R2 — Maximum participants per room per mode / plan tier (clarify-focus #2; spec C2)

**Decision.** Numeric participant limits are **not owned here**. This feature
enforces a configured cap at media-join via a **`MediaCapacityPort`** with a
**permissive default** (`UnlimitedMediaCapacityAdapter.capacityFor() → null`).
When a cap is configured and a join would exceed the count of currently-connected
participants, the join is refused `409 MEDIA_CAPACITY_REACHED`; when none is
configured, the join proceeds. Per-mode practical shaping (private = 1:1) is
mode behavior, not a separate owned number.

**Rationale.** Build-order rule — plan-tier limits are owned by 015 and
per-meeting caps by 002 (both higher-/sibling-numbered). The precedent is
already in the codebase twice (`room-capacity.port.ts`,
`plan-limits.port.ts`), and 003 handled capacity this exact way (its C8). Keeps
billing internals decoupled (Article V).

**Alternatives considered.**
- *Hard-code per-mode caps here:* rejected — duplicates ownership of a number
  that 015/002 must own; would drift from billing.
- *No capacity check at all:* rejected — the spec requires a clear capacity
  refusal (FR-028/SC-013); the seam costs nothing and satisfies the requirement
  with a permissive default.

---

## R3 — Quality ladders & the exact low-bandwidth fallback policy (clarify-focus #3; spec C3)

**Decision.** Behavior is fixed; numbers are tuning parameters chosen in
implementation, not spec/contract surface. Each participant receives the highest
quality their connection + the room mode can sustain; as bandwidth drops, video
steps down automatically and the participant is **never disconnected solely for
reduced bandwidth**; under sustained low bandwidth that cannot support usable
video, the experience falls back to **audio-first** (video suspended/minimized)
and the participant is informed; on recovery it steps back up without a manual
rejoin. Mechanism: LiveKit **simulcast + adaptive stream + dynacast** drive
per-subscriber quality automatically; the client additionally enforces an
explicit audio-first state (stop publishing video, prioritize audio) when a
**sustained-low-bandwidth threshold** is crossed. The threshold/duration and the
bitrate ladder are env-/constant-tunable
(`MEDIA_LOW_BANDWIDTH_SUSTAINED_SEC`, a small ladder constant), not part of the
OpenAPI contract.

**Rationale.** The headline NFR ("graceful degradation, not disconnection") is
the behavior the success criteria measure (SC-004); Article-style SCs stay
technology-agnostic, so codec ladders must not leak into the contract (the spec
quality checklist explicitly flagged this). LiveKit's built-in adaptivity covers
the common case; the explicit client audio-first state guarantees the fixed
policy direction even when the SFU would keep trying low-rate video.

**Alternatives considered.**
- *Encode a fixed bitrate ladder in the contract/spec:* rejected — leaks
  implementation, makes SCs technology-specific, and couples the API to codec
  choices.
- *Rely only on the SFU's automatic adaptation (no explicit audio-first state):*
  rejected — does not guarantee the spec's "fall back to audio-first" obligation
  (FR-015) under pathological links; the explicit state makes the behavior
  testable and deterministic.

---

## R4 — TURN/relay strategy for restrictive networks; in-region relay for residency (clarify-focus #4; spec C4)

**Decision.** Restrictive-network traversal is handled by an **in-region TURN
relay** that is part of the LiveKit deployment (configured via the same
`LIVEKIT_URL`/credentials env the SFU uses). Behaviorally, a participant on a
restrictive network still connects (through the relay); media never traverses
out-of-region infrastructure. This is a **deployment/plan concern**; no code path
in 004 connects to a relay tonight (the default adapter never connects).

**Rationale.** Article IV (residency — the relay must be in-region; an
out-of-region relay is rejected) and the standing decision (self-hosted
in-region with in-region TURN). The spec asserts only the observable outcome
(connectivity on restrictive networks + residency), keeping transport internals
out of scope.

**Alternatives considered.**
- *Public/global STUN-only with no TURN:* rejected — fails on symmetric NAT /
  restrictive corporate or mobile networks (the exact "rural mobile data"
  persona), violating the resilience promise.
- *Third-party global TURN (e.g. a managed relay):* rejected — out-of-region
  relays break DPDP residency (Article IV).

---

## R5 — Who can change layout/mode + per-participant overrides (clarify-focus #5; spec C5)

**Decision.** Two distinct concepts:
- **Room mode** (consultation/class/private/observation/low-bandwidth) is
  **host-authoritative** — only the host (or a role the org/template explicitly
  permits; default-deny otherwise) may change it. It is a **server-authoritative,
  audited control action**: a non-host attempt is denied `403
  PERMISSION_DENIED` and recorded (`media.mode_change_denied`); a permitted
  change is recorded (`media.mode_changed`, old→new) and broadcast. Concurrent
  changes resolve **last-write-wins** via a guarded compare-and-set; the room
  never lands in a contradictory mode (FR-023).
- **Personal layout** (grid vs active-speaker) is a **per-viewer** client choice
  affecting only that viewer's screen; it is **not** server state and **not**
  audited (it is at most session telemetry). Active-speaker detection is
  client-side from the SFU's active-speaker signal, **debounced** to avoid
  thrash, with a sensible default on silence (FR-020).

**Authorization mechanism.** A host in-session typically holds a `meeting_host`
session token (the 003 link-join path), not necessarily a member access token.
So mode-change authorization is performed **in-handler against the verified
token's role**, exactly as 003's lobby services authorize host actions — not via
the `@OrgScoped`+`@RequirePermission` member guard alone. A `session:read`
permission is added for the **member/admin observation** surface (staff watching
quality/roster), and a `session:moderate` permission is reserved (unused tonight)
for future host-moderation (C9).

**Rationale.** Feature-specific standing decision (in-room control via a NestJS
WebSocket gateway; layout/mode change is an authorized, audited control action) +
Articles I/VI (default-deny, least privilege) + Article XIV (the control action
is audited). Separating host-level room mode from per-viewer personal layout
keeps the audited surface minimal (only trust-relevant room changes) while
preserving each viewer's freedom — which also satisfies the accessibility
expectation that a viewer can pick a comfortable layout.

**Alternatives considered.**
- *Make personal layout server state and audit it:* rejected — bloats the
  tamper-evident log with high-frequency non-trust events (Article XIV/XIII;
  spec C8) and needlessly couples viewers.
- *Authorize mode change purely via the member permission guard:* rejected — an
  in-session host on a host link has no member access token; the in-handler
  token-role check (003's pattern) is the correct authority and still
  default-deny.
- *First-write-wins / locking on mode:* rejected — last-write-wins is the spec's
  chosen determinism (FR-023) and avoids a stuck lock if a co-host drops.

---

## R6 — Consuming the admission handoff from 003 (integration; spec C6)

**Decision.** A media token is minted **only** when the caller is an `ADMITTED`
`LobbyArrival` for the target meeting/occurrence. The mint endpoint verifies the
caller's session token (`guest_session` for participants, `meeting_host` for
hosts — the same tokens 003 consumes), resolves the identity exactly as 003 does
(`resolvedIdentityKey = acct:<id> | guest:<id>`), looks up the latest
`LobbyArrival` for that identity + meeting, and requires `state === 'ADMITTED'`
(equivalently, that `toMediaHandoff()` would return non-null). Anyone not
admitted → `403 NOT_ADMITTED`, no credential issued, recorded
`media.access_refused`. The mediaHandoff payload is the precondition contract; no
new admission logic is added here.

**Rationale.** Blueprint dependency 003→004 + the explicit orchestrator
instruction to consume the AdmissionState/`mediaHandoff` seam; Articles I/VI
(the waiting room is meaningless if media can be joined directly). The role on
the credential (host/participant publish+subscribe vs observer subscribe-only)
is what makes observation mode safe.

**Alternatives considered.**
- *Re-implement admission in 004:* rejected — violates ownership/build order;
  003 is authoritative.
- *Trust the client's claim of admission:* rejected — default-deny requires the
  server to re-verify the `LobbyArrival` state on every mint.

---

## R7 — Role-scoped credential grants (integration)

**Decision.** The media token's capabilities are derived from the participant's
resolved role at mint time:
- **Host / Practitioner / Participant** → `roomJoin`, `canSubscribe: true`,
  `canPublish: true`, `canPublishData: true` (full A/V participation).
- **Observer** (assistant/trainee admitted in an observation capacity) →
  `roomJoin`, `canSubscribe: true`, `canPublish: false`, `canPublishData: false`
  (receive-only; cannot publish disruptive media — enforced at the SFU by the
  grant, not just the UI).

The role is captured on `ParticipantMediaState.participantRole`
(`HOST | PARTICIPANT | OBSERVER`) and stamped into the token grant. Tokens are
**short-lived** (`MEDIA_TOKEN_TTL_SEC`, minutes) and bound to the room name
(org+meeting+occurrence-namespaced) and the participant identity; an expired
token cannot obtain new media access (FR-025). Renewal for a still-`ADMITTED`
participant is a safe re-mint (idempotent).

**Rationale.** FR-024/FR-025/SC-009 require enforcement at the credential level,
not the UI — LiveKit grants enforce publish/subscribe at the SFU, so an
observer's receive-only constraint holds even against a tampered client. Article
VI least privilege.

**Alternatives considered.**
- *UI-only observer restriction:* rejected — a tampered client could publish;
  the grant must enforce it server/SFU-side.
- *Long-lived tokens:* rejected — Article I/VI; a short TTL bounds replay and
  matches the spec's "short-lived credential".

---

## R8 — Real-time control plane: the `/session` socket.io gateway (integration)

**Decision.** In-room control state (active mode, per-participant mute/camera,
roster, connection-quality summary) is propagated by a **push-only socket.io
gateway** on a **new `/session` namespace**, mirroring 003's `LobbyGateway`:
- Handshake auth resolves the principal from the token (`guest_session` →
  participant scoped to their arrival's meeting; `meeting_host` → host;
  member access token → staff observer for an entitled meeting), DB-/token-
  authoritatively; an unresolvable or unentitled socket is **disconnected**
  (default-deny). Cross-org/foreign-meeting joins are refused on the wire.
- The socket **carries no mutations**. Every authoritative write
  (mute/camera/mode/connect/leave) is a **REST endpoint** that commits, then the
  gateway **re-emits the committed delta**; clients reconcile by treating REST as
  truth (the socket is a hint), exactly as the lobby does
  (`use-lobby-socket.ts` invalidates the TanStack Query cache).
- The gateway **is** the default `SessionRealtimePort` adapter, bound
  `useExisting`; tests override the port with a recording in-memory adapter so
  the suite never opens a socket. It self-disables when
  `SESSION_REALTIME_ENABLED=false` (REST poll remains the fallback).

Rooms (socket.io rooms) per meeting: `session:<meetingId>` for connected
participants (control state), and a staff/host channel reused for observation.

**Rationale.** Standing decision (in-room control via a NestJS WebSocket gateway,
reuse the 003 socket.io pattern) + Article X/XIII (server-authoritative control
state; clients never own room-control truth). Reusing the proven pattern
minimizes new surface and keeps testability identical (recording adapter).

**Alternatives considered.**
- *Carry mutations over the socket:* rejected — duplicates authorization/audit
  off the REST path and complicates idempotency/replay; 003 deliberately keeps
  the socket push-only.
- *Server-Sent Events / raw WebSocket:* rejected — socket.io + the gateway
  primitives are already in the stack and proven by 003; rooms/namespaces give
  per-meeting fan-out for free.
- *Propagate control state via LiveKit data channels only:* rejected — control
  truth must be server-authoritative and auditable; a data channel is
  client-to-client and would let clients own room state.

---

## R9 — `droppedAt` ownership and the reconnect/re-admission loop (owned capability; spec C3/US3)

**Decision.** 004 **sets `LobbyArrival.droppedAt`** when a connected
participant's media session ends ungracefully or the bounded reconnect window
elapses without recovery: (a) on an explicit leave/disconnect signal, and (b) by
the **`session-reconcile.sweeper`** (`@nestjs/schedule`) that finds
`ParticipantMediaState` rows whose `lastSeenAt` is older than the reconnect
window and reconciles them to `DISCONNECTED`, stamping the matching
`LobbyArrival.droppedAt`. Within the bounded window the client auto-reconnects
(LiveKit reconnection) and presence is preserved (the `ParticipantMediaState`
row flips `RECONNECTING → CONNECTED`); only after the window does the participant
become `DISCONNECTED` + `droppedAt` set, after which a fresh `beginWaiting`
(003) fast-paths to `READMISSION` (003's existing `tryReadmission`). A test
proves this loop end-to-end. The reconnect window is `MEDIA_RECONNECT_WINDOW_SEC`
(server-authoritative bound, Article X).

**Rationale.** Build-order rule's "REPLACE the stub the earlier feature
reserved": 003 reserved `droppedAt` for 004 and its fast-path already consumes
it; 004 must produce it and prove the earlier feature flows through it. Bounded,
server-side, idempotent (Article X). The roster reconciliation also satisfies
FR-027/SC-012 (no phantom participants).

**Alternatives considered.**
- *Let the client set droppedAt / decide disconnection:* rejected — Article X
  (server-authoritative); a client cannot be trusted to declare its own
  presence terminal.
- *Eject immediately on first drop:* rejected — violates "graceful degradation,
  never silent disconnection" (the whole point of US3); the bounded window must
  elapse first.

---

## R10 — Audit vs telemetry split + the audit catalog (integration; spec C8)

**Decision.** Add a **`MEDIA_ACTIONS`** catalog to `packages/shared/src/audit.ts`
and a typed `media-events.ts` constructor module (mirroring `lobby-events.ts`),
emitted through the existing `AuditRecorder`. **Audit** (trust-relevant):
`media.mode_changed`, `media.mode_change_denied`, `media.credential_issued`,
`media.access_refused`. Each carries actor (account/guest/system), target (room
or participant), before/after where applicable, timestamp, correlation id, and
is org-stamped. **Telemetry** (not audit): connection quality, reconnect counts,
and routine self-actions (self-mute, personal-layout switch) flow through the
PII-free `TelemetryPort` (018 seam). The recorder's `KNOWN_ACTIONS` allowlist is
widened to include `MEDIA_ACTIONS` (same change 003 made for `LOBBY_ACTIONS`).

**Rationale.** Article XIV defines what must be audited (authorization decisions
+ credential issuance are exactly that); auditing every self-mute would bloat the
tamper-evident log without trust value (Article XIII; spec C8). Telemetry is the
higher-numbered feature 018's concern, consumed via a port stub.

**Alternatives considered.**
- *Audit self-mute / layout switches:* rejected — high-frequency, low-trust;
  bloats the log (C8).
- *Emit quality telemetry to the audit log:* rejected — Article XIII keeps
  operational/quality signals separate from the tamper-evident trail.

---

## R11 — Pre-join device test + device selection (integration; US1/FR-008..FR-012)

**Decision.** Pre-join is a **client-only** step (no server state): the browser
enumerates devices (`navigator.mediaDevices.enumerateDevices`), previews the
selected camera, shows a live mic input-level meter (WebAudio analyser on the
selected mic track), and tests the selected speaker; the chosen device ids are
persisted (e.g. `localStorage`) and applied to the LiveKit room on connect.
Mid-call device loss (`devicechange`) informs the participant and lets them
re-select without leaving (LiveKit `switchActiveDevice`). No camera/mic →
audio-only / listen-only entry is allowed; the roster shows the participant
accordingly. The `livekit-client` and the device APIs are wrapped behind a thin,
**mockable module boundary** (`lib/livekit.ts`, `lib/media-devices.ts`) so
component tests run on MSW + a mocked SDK with no real media.

**Rationale.** Article III (low friction; camera never mandatory) + the spec's
device-test requirements; the mockable boundary satisfies Article XX (media
never opens in tests).

**Alternatives considered.**
- *Store device selection server-side:* rejected — it is a per-device client
  preference with no trust relevance; server storage adds PII surface for no
  benefit.
- *Block entry without a camera:* rejected — FR-002 forbids it.

---

## R12 — Frontend control state: TanStack Query vs the media SDK (integration)

**Decision.** **Control endpoints** (mint token, room state/roster, mode change)
go through **TanStack Query over `@repo/api-client`** (Article XIX). The
**media plane** (tracks, publish/subscribe, reconnection, adaptive quality) is
managed by **`livekit-client` directly** in `use-livekit-room.ts` — **not**
TanStack Query (streams are imperative, event-driven, and not request/response).
The `use-session-socket.ts` hook invalidates the control-state cache on each
committed delta (mirror of `use-lobby-socket.ts`). 403 = no consent/ not
permitted, 409 = invalid state transition — surfaced as typed errors per the
stack reference.

**Rationale.** The plan prompt is explicit ("TanStack Query for control
endpoints; the SFU SDK manages media streams (not TanStack Query)"). Article XIX
applies to the API client, not to a media transport SDK.

**Alternatives considered.**
- *Wrap media tracks in TanStack Query:* rejected — a category error
  (query-cache semantics don't fit live streams) and fights the SDK.
- *Hand-write a fetch layer for control endpoints:* rejected — Article XIX
  (generated client only).

---

## Resolved unknowns summary

| Technical Context item | Resolution |
|---|---|
| Media SFU choice | LiveKit self-hosted in-region behind `MediaServerPort`; `LocalLiveKitAdapter` (no live connect) tonight (R1). |
| Participant capacity | `MediaCapacityPort`, permissive default; 015/002 own the numbers (R2). |
| Quality ladder / audio-first | Behavior fixed; numbers tunable; LiveKit simulcast+dynacast + explicit client audio-first state (R3). |
| TURN/relay residency | In-region relay in the SFU deployment; deployment concern; residency preserved (R4). |
| Who changes mode / personal layout | Host-authoritative audited mode; per-viewer non-audited layout; in-handler token-role authz (R5). |
| Admission gating | Mint only for `ADMITTED` LobbyArrival; consume 003's `mediaHandoff` (R6). |
| Credential scoping | Role-scoped LiveKit grants (observer = subscribe-only), short TTL (R7). |
| Real-time control transport | Push-only `/session` socket.io gateway = default `SessionRealtimePort` adapter (R8). |
| droppedAt ownership | 004 sets it (leave + reconcile sweeper); proves 003 fast-path loop (R9). |
| Audit vs telemetry | `MEDIA_ACTIONS` via `AuditRecorder` for trust events; PII-free `TelemetryPort` for the rest (R10). |
| Pre-join / devices | Client-only enumerate/preview/level/test; mockable SDK boundary (R11). |
| Frontend state split | TanStack Query for control; `livekit-client` for media (R12). |

All NEEDS CLARIFICATION items are resolved. No open questions block Phase 1.
