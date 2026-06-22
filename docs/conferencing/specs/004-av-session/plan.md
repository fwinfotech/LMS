# Implementation Plan: Audio/Video Session Experience

**Branch**: `004-av-session` | **Date**: 2026-06-11 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `specs/004-av-session/spec.md`

## Summary

Feature 004 is the live room: it connects an admitted participant to real-time
audio/video, lets each participant control their own mic/camera and devices,
keeps the room resilient on poor networks (graceful degradation, bounded
auto-reconnect, never silent disconnect), surfaces grid/active-speaker layouts,
and makes the room niche-aware via five host-authoritative adaptive modes
(consultation, class, private, observation, low-bandwidth).

**Two planes.** The **media plane** is a self-hosted in-region WebRTC SFU
(LiveKit, AWS Mumbai) that participants' devices connect to directly. The
**control plane** is the NestJS backend: it is authoritative for room mode and
the mute/camera roster, and it mints **short-lived, role-scoped LiveKit access
tokens** — but **only after admission (003) succeeds**. The SFU is integrated
behind a `MediaServerPort` whose default adapter computes a token locally via
`livekit-server-sdk` (pure JS, server-side only) and **never connects to a live
server**; all tests mock at the port/SDK boundary, so the quality gates need no
running SFU.

**Inbound seam from 003.** Admission already emits a `mediaHandoff` payload
(`{ meetingId, occurrenceId, admittedAt }`) on `ArrivalSelfDto` for an `ADMITTED`
`LobbyArrival`. This feature consumes that handoff: a media token is minted only
for a person whose `LobbyArrival` is `ADMITTED`; everyone else is refused
(default-deny). 003 already reserved `LobbyArrival.droppedAt` as
"the connection-lost state owned by 004" and keys its re-admission fast-path off
it — so this feature **owns setting `droppedAt`** when a participant's media
session ends ungracefully, and 003's existing fast-path then handles rejoin.

**In-room control** rides a push-only NestJS socket.io gateway on a new
`/session` namespace, reusing the exact pattern feature 003 established for
`/lobby` (handshake auth resolves the principal DB-/token-authoritatively; the
socket carries no mutations; every authoritative write is a REST endpoint that
re-emits the committed delta). Audit events for trust-relevant control actions
(mode change, denied mode change, credential issuance, media-access refusal) flow
through the existing `AuditRecorder` (Article XIV); quality/reconnect telemetry
flows through a stubbed `TelemetryPort` (owned by 018); the per-meeting cap rides
a `MediaCapacityPort` (owned by 015/002) with a permissive default.

## Technical Context

**Language/Version**: TypeScript 5.9 (repo strict config — `strict`,
`noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `noImplicitOverride`,
`useUnknownInCatchVariables`, `verbatimModuleSyntax`; **no `any`**). Node.js 24 LTS.

**Primary Dependencies**: NestJS 11 (ESM, NodeNext) · `@nestjs/websockets` +
`@nestjs/platform-socket.io` + `socket.io` (already present, used by 003) ·
`livekit-server-sdk` (**new** — server-side token mint only) · Prisma 7.8 +
`@prisma/adapter-pg` · `@nestjs/swagger` → OpenAPI 3.1 · `class-validator` /
`class-transformer` DTOs + Zod for external payloads · `jose` (existing
`TokenService`) · Pino structured logs. Frontend: React 19 + Vite, react-router
v7, TanStack Query v5 (control endpoints only) over `@repo/api-client`,
`socket.io-client` (already present), `livekit-client` (**new** — manages media
streams, not via TanStack Query), react-i18next (en + hi).

**Storage**: PostgreSQL 17 via Prisma. Additive models only:
`MediaSession`, `ParticipantMediaState` (+ enums `MediaRoomMode`,
`MediaConnectionState`, `MediaParticipantRole`). No existing model is rewritten;
one additive write to an existing nullable column is performed (003's existing
`LobbyArrival.droppedAt`, already in the schema). See [data-model.md](./data-model.md).

**Testing**: Vitest 4. API: black-box over a booted Nest app
(`apps/api/test/helpers.ts`), the SFU mocked at the `MediaServerPort` boundary,
the realtime gateway overridden with a recording `SessionRealtimePort` adapter
(exactly as 003 does for `LOBBY_REALTIME_PORT`). Web/admin: Vitest +
@testing-library/react, HTTP mocked with MSW from the OpenAPI contract; the
LiveKit client SDK mocked at the module boundary; no live socket.

**Target Platform**: Linux server (API) + modern evergreen browsers (web/admin
SPA). Media residency: AWS Mumbai (in-region SFU + in-region TURN/relay).

**Project Type**: Web application — NestJS control-plane API + two React SPAs in
an existing pnpm monorepo. Matches the established `apps/api`, `apps/web`,
`apps/admin`, `packages/*` layout.

**Performance Goals**: Real-time A/V latency suitable for live conversation
(media plane handled by the SFU). Control-state propagation (mode/mute/camera) to
all entitled participants within a few seconds (SC-002). Active-speaker focus
follows the speaker within a short conversational delay and is debounced
(FR-020). Token mint is a sub-request operation (local crypto; no network in the
default adapter).

**Constraints**: Graceful degradation, never silent disconnect (SC-004); bounded
auto-reconnect window with preserved presence (SC-005). Default-deny on every
media-access and mode-change path (Article VI). Tenant isolation at the
data-access layer on every media/roster/control surface (Article VII). DPDP
residency: media + relay + control state stay in-region; telemetry is PII-free
and carries no media content (Article IV). Server-authoritative control state;
clients never own room-control truth (Article X/XIII).

**Scale/Scope**: MVP slice — core A/V + mic/camera self-control + bounded
reconnect + basic grid/active-speaker layout + admission-gated role-scoped media
access (US1, US2, US3, US5, US6). V1 slice — adaptive room modes (US4),
device-test polish, noise suppression (US7). Out of scope (documented,
unimplemented): host force-mute/ejection, captions/transcription, virtual
backgrounds, advanced mode presets (V2). Cross-feature seams: 015/002 capacity,
018 telemetry, 008 recording indicator, 009 audit backbone — all consumed via
ports with safe defaults.

## Constitution Check

*GATE: evaluated before Phase 0 and re-checked after Phase 1 design. Result:
PASS — no exceptions required.*

| Article | Verdict | How this plan complies |
|---|---|---|
| **I — Security by default** | PASS | Media access is default-deny: a token is minted ONLY for an `ADMITTED` `LobbyArrival` (consumes 003's `mediaHandoff`). Tokens are short-lived and role-scoped. Mode change is host-authoritative and recorded. No insecure default — there is no path to media without admission. |
| **II — Niche-aware UX** | PASS | The five adaptive room modes (consultation/class/private/observation/low-bandwidth) are the niche differentiator; the default mode is carried from the meeting/template (`Meeting.layoutMode`, 002/011) and the model is identical across verticals (relabeling is i18n-only). |
| **III — Low-friction joining** | PASS | A participant joins media with the same display-name-only guest identity from 001/002 — no extra account. Camera is never mandatory (FR-002); device test is a convenience, not a gate. |
| **IV — Compliance posture first (DPDP)** | PASS | Self-hosted in-region SFU + in-region TURN/relay (data residency, C1/C4); telemetry is PII-free and excludes media content (FR-032); media is never recorded here (008). Lawful-basis/consent gating for entry is interposed by the owning feature (012) ahead of the media handoff; this feature establishes media only post-admission. |
| **V — Workflow over bloat** | PASS | Every capability maps to delivering a session (A/V, devices, reconnect, modes). Host moderation (force-mute/ejection) is explicitly deferred (C9) to keep the MVP room focused. |
| **VI — Least privilege / default-deny** | PASS | Role-scoped credential: host/participant publish+subscribe, observer subscribe-only (no disruptive publish). A non-host mode change is denied with a recorded `media.mode_change_denied` (default-deny). The gateway disconnects an unresolvable/unentitled socket. |
| **VII — Multi-tenant isolation** | PASS | `MediaSession` and `ParticipantMediaState` are tenant-scoped (`organizationId`), accessed via `TenantPrismaService` for member surfaces and the org-claim-scoped raw client for token-verified public surfaces (mirroring 003's split). LiveKit room names are namespaced by org+meeting; a token's grant is scoped to exactly one room. |
| **VIII — Privacy & consent first-class** | PASS (seam) | This feature does not author/store consent; a required consent step (012) is interposed before the media handoff is honored. No new consent surface here; recorded as a deferred dependency. |
| **IX — Data minimization & retention** | PASS | The media-state tables store operational session state (role, connection/mute/camera state, quality bucket) — no media content, no transcripts. Retention of these rows follows the meeting's policy (config owned by 009/policy features); telemetry is PII-free. |
| **X — Server-authoritative scheduling** | PASS | The bounded reconnect/credential lifetime and stale-roster reconciliation are server-side and idempotent. A `@nestjs/schedule` sweeper reconciles phantom participants and expires stale sessions (mirrors 003's `lobby-idle.sweeper`), using a guarded `updateMany` compare-and-set. Clients never own room-control truth. |
| **XI — Contract-first API** | PASS | All control endpoints are NestJS controllers with `@nestjs/swagger` decorators → OpenAPI 3.1; `@repo/api-client` is regenerated and committed; frontends consume the generated client only. WebSocket events are documented in [contracts/session-realtime.md](./contracts/session-realtime.md) (socket.io is out of the OpenAPI HTTP contract by nature; the doc is the contract, as 003 did). |
| **XII — Idempotency & safe retries** | PASS | Mode change is a guarded compare-and-set with last-write-wins (FR-023) returning typed `409 INVALID_MEDIA_STATE` on an incompatible transition; token issuance is safe to retry (re-mint for a still-`ADMITTED` participant); a duplicate connect reconciles to the existing `ParticipantMediaState` row (unique on session+identity). |
| **XIII — Observability** | PASS | Every control request/op carries the `x-correlation-id` (existing middleware); gateway events carry a correlation id; logs are structured Pino with PII/secret redaction (the LiveKit token is redacted like other tokens). `console.log` is not used. |
| **XIV — Tamper-evident audit log** | PASS | Trust-relevant control actions (`media.mode_changed`, `media.mode_change_denied`, `media.credential_issued`, `media.access_refused`) are emitted through the existing `AuditRecorder` port (the recorded Article XIV exception inherited from 001 — Postgres-backed until 009's hash-chained backbone lands, no event lost). Routine self-mute / personal-layout actions are telemetry, not audit (C8). |
| **XV — Tests are mandatory** | PASS | Critical paths get negative tests: non-admitted media refused, expired credential refused, observer cannot publish, non-host mode change denied+recorded, capacity refusal, do-not-disconnect-on-bandwidth, reconnect-within-window, roster reconciliation, tenant isolation. Listed under [quickstart.md](./quickstart.md) and Phase 1. |
| **XVI — Reproducible migrations & builds** | PASS | Schema change ships as one additive Prisma migration (`pnpm --filter @repo/database migrate:dev -- --name media_session`). No non-declarative SQL needed for 004 (the audit append-only trigger is 009's). |
| **XVII — Type safety & boundary validation** | PASS | Strict TS, no `any`. Every external boundary validated: class-validator DTOs (global ValidationPipe whitelist+forbidNonWhitelisted) for HTTP; explicit in-handler validation of socket payloads; Zod for any external/SDK-shaped payload. `@ApiProperty({ type })` is explicit (tsx/esbuild emit no decorator metadata — repo gotcha). |
| **XVIII — Quality gates** | PASS | `pnpm -r typecheck && pnpm -r lint && pnpm -r test && pnpm -r build` must be green; contract regen (`@repo/api-client generate`) is part of the change. |
| **XIX — Generated clients only** | PASS | web/admin call `@repo/api-client` exclusively for control endpoints; no bespoke fetch layer. The LiveKit media SDK is not an API client — it is the media-plane transport, used directly (the plan prompt's explicit design). |
| **XX — Frontend testing & contract-driven mocks** | PASS | UI components have Vitest + RTL tests; HTTP is mocked via MSW generated from OpenAPI (single mock layer); the LiveKit client is mocked at the module boundary so media never opens in tests; frontend work can start against MSW before endpoints are wired. |

**Cross-cutting**: Accessibility (WCAG 2.2 AA) — in-call controls are
keyboard-operable, never rely on color alone (mute/quality have non-color cues),
controls are captions-ready. i18n — all participant-facing strings are en+hi
keys. Default-deny — every ambiguous permission/policy resolves to denial plus an
audit event.

**No Complexity Tracking entries** — the design introduces no constitution
deviation. (The media SFU and the LiveKit token-mint are not a deviation: they
are the feature-specific standing decision, and the audit-store-via-port reuse is
the already-recorded Article XIV exception from 001.)

## Deferred dependencies (build-order seams)

This feature is number 004; capabilities owned by higher-numbered features are
consumed via ports with safe defaults and recorded here. Capabilities this
feature OWNS that earlier features stubbed are replaced and proven.

**Consumed seams (depend on a port; safe default adapter; no live build tonight):**

- **003 admission handoff (inbound, REAL — already built):** consume
  `LobbyArrival` state + the `mediaHandoff` (`{ meetingId, occurrenceId,
  admittedAt }`) exposed on `ArrivalSelfDto`/`toMediaHandoff`. A media token is
  minted only when the caller's `LobbyArrival` is `ADMITTED`. No new admission
  logic; 003 is authoritative for "who may join media".
- **Media SFU (LiveKit) via `MediaServerPort`:** default
  `LocalLiveKitAdapter` computes a room-scoped, role-scoped, short-lived access
  token with `livekit-server-sdk` and **never opens a connection**. Production
  binding (live SFU URL + API key/secret from env) is a deployment concern; the
  port interface does not change. All tests bind a recording/mock adapter.
- **TURN/relay for restrictive networks (C4):** an in-region relay is part of the
  SFU deployment (env-configured `LIVEKIT_URL`/credentials). Behaviorally the
  spec asserts only connectivity + residency; no code path here connects tonight.
- **015/002 participant cap via `MediaCapacityPort`:** default
  `UnlimitedMediaCapacityAdapter` returns `null` (no cap ⇒ join proceeds),
  mirroring 002's `UnlimitedPlanLimitsAdapter` and 003's
  `UnlimitedRoomCapacityAdapter`. When a cap is configured, a join that would
  exceed it is refused `409 MEDIA_CAPACITY_REACHED`.
- **018 telemetry via `TelemetryPort`:** default `LoggingTelemetryAdapter` logs
  PII-free quality/reconnect signals (no media content) and sends nothing.
  Feature 018 replaces the binding without changing the interface.
- **008 recording indicator (outbound seam):** the gateway is the plane the
  recording indicator will ride; no recording state is produced here. A
  `recordingActive` field is reserved on the room-state DTO defaulting to
  `false`; 008 will drive it. Documented, not implemented.
- **009 audit backbone:** emit via the existing `AuditRecorder` (Postgres-backed
  recording interface). When 009 lands, the same events flow through the
  hash-chained store unchanged (the recorded Article XIV exception from 001).
- **011/012 consent / required pre-entry step:** a required consent step is
  interposed by the owning feature before the media handoff is honored. This
  feature establishes media for a participant who has cleared admission and any
  interposed step; it neither authors nor stores consent.

**Owned capability that an earlier feature stubbed (REPLACE + prove):**

- **`LobbyArrival.droppedAt` (the connection-lost state, C3):** 003 added this
  nullable column and its re-admission fast-path keys off it, but nothing sets
  it yet. This feature SETS `droppedAt` when a participant's media session ends
  ungracefully / the reconnect window elapses, via the session sweeper and the
  leave/disconnect path. A test proves the loop: drop a media participant →
  `droppedAt` set → a fresh `beginWaiting` (003) fast-paths to `READMISSION`.
  This is an additive write to an existing column; no 003 model is reshaped.

## Project Structure

### Documentation (this feature)

```text
specs/004-av-session/
├── plan.md              # This file
├── research.md          # Phase 0 — decisions + rationale + alternatives (clarify-focus items)
├── data-model.md        # Phase 1 — Prisma additions: models, enums, relations, indexes, scoping
├── quickstart.md        # Phase 1 — how to exercise the feature + verify locally
├── contracts/           # Phase 1 — endpoint + realtime-event contracts
│   ├── README.md
│   ├── media-access.md          # POST media token (admission-gated, role-scoped)
│   ├── session-room.md          # room state, roster, mode change (host), leave
│   ├── session-realtime.md      # /session socket.io gateway events (push-only)
│   └── errors.md                # typed error codes incl. 403/409 semantics
├── spec.md              # Input
└── tasks.md             # Phase 2 — created by /speckit-tasks (NOT here)
```

### Source Code (repository root) — matches the existing scaffold

```text
apps/api/src/
├── media/                          # NEW — the 004 control-plane module
│   ├── media.module.ts             # MediaModule: controllers + request-scoped services + ports + gateway + sweeper
│   ├── media.controller.ts         # PUBLIC token-verified: mint media token, get room state/roster, connect-confirm, leave
│   ├── media-mode.controller.ts    # host-authoritative room-mode change (token-verified, in-handler authz)
│   ├── session-admin.controller.ts # @OrgScoped member surface: staff read of roster/quality for own meetings
│   ├── media.service.ts            # token mint (admission-gated), connect/disconnect, roster, droppedAt write
│   ├── media-mode.service.ts       # mode change (guarded LWW), audit, realtime publish
│   ├── media.mappers.ts            # the single DTO projection point (role-aware)
│   ├── media.gateway.ts            # push-only socket.io /session gateway = default SessionRealtimePort adapter
│   ├── session-reconcile.sweeper.ts# @nestjs/schedule: phantom-roster + stale-session reconciliation (sets droppedAt)
│   ├── media-server.port.ts        # MediaServerPort + LocalLiveKitAdapter (livekit-server-sdk, no live connect)
│   ├── session-realtime.port.ts    # SessionRealtimePort (push) — gateway is the default adapter
│   ├── media-capacity.port.ts      # MediaCapacityPort + UnlimitedMediaCapacityAdapter (015/002 seam)
│   ├── telemetry.port.ts           # TelemetryPort + LoggingTelemetryAdapter (018 seam)
│   └── dto/
│       ├── media-access.dto.ts     # request/response for token mint
│       ├── session-room.dto.ts     # room state, roster entry, mode-change body
│       └── session-events.dto.ts   # realtime delta payload shapes (shared with gateway)
├── audit/
│   └── media-events.ts             # NEW — typed audit-event constructors (mirror lobby-events.ts)
└── config/env.ts                   # EXTEND — LiveKit + media reconnect/telemetry env vars

apps/api/test/                      # NEW black-box specs (see quickstart.md for the matrix)
├── us1-media-join.spec.ts          ├── us6-admission-gated-access.spec.ts
├── us2-self-control-state.spec.ts  ├── media-tenant-isolation.spec.ts
├── us3-reconnect-degrade.spec.ts   ├── media-capacity-seam.spec.ts
├── us4-room-mode.spec.ts           ├── media-audit-coverage.spec.ts
├── us6-role-scoped-grant.spec.ts   └── media-droppedat-readmission.spec.ts  # proves the 003 fast-path loop

packages/database/prisma/
└── schema.prisma                   # EXTEND — additive: MediaSession, ParticipantMediaState, 3 enums

packages/shared/src/
├── audit.ts                        # EXTEND — add MEDIA_ACTIONS catalog + union
├── rbac.ts                         # EXTEND — add session:read (+ session:moderate reserved, unused tonight)
└── index.ts                        # EXTEND — re-export MEDIA_ACTIONS / MediaAction

packages/api-client/src/schema.ts   # REGENERATE + commit (openapi-typescript)

apps/web/src/
├── pages/session/
│   ├── room.tsx                    # the live room: media tiles, controls, layout switch, quality, reconnect
│   ├── prejoin.tsx                 # pre-join device test (enumerate/preview/level meter/speaker test)
│   └── session.test.tsx            # RTL + MSW + mocked livekit-client
├── hooks/
│   ├── use-media-token.ts          # TanStack Query: mint token (control endpoint)
│   ├── use-session-room.ts         # TanStack Query: room state/roster + mode-change mutation
│   ├── use-session-socket.ts       # socket.io /session push → cache invalidation (mirror use-lobby-socket)
│   └── use-livekit-room.ts         # wraps livekit-client: connect, tracks, reconnect, degradation (NOT TanStack Query)
├── lib/
│   ├── media-devices.ts            # device enumeration/selection + persisted choice
│   └── livekit.ts                  # thin client factory (mockable boundary)
├── app.tsx                         # ROUTES — add /session/:meetingId/prejoin and /session/:meetingId
└── locales/{en,hi}.ts              # EXTEND — session.* i18n keys

apps/admin/src/                     # staff observation of live quality/roster for owned meetings (read-only)
└── pages/sessions/…                # mirrors apps/web hooks against @repo/api-client; MSW-tested
```

**Structure Decision**: Web application in the existing pnpm monorepo. A new
`apps/api/src/media/` module mirrors the **feature-003 `lobby/` module shape
exactly**: thin controllers; request-scoped services owning logic + audit; ports
with safe default adapters for every cross-feature seam; a push-only socket.io
gateway that doubles as the default realtime-port adapter and self-disables via
an env flag; a `@nestjs/schedule` reconciliation sweeper. Frontend mirrors the
**feature-003 lobby/join page + hook shape**: control state over TanStack Query +
`@repo/api-client`, real-time via a socket hook that invalidates the cache, with
the media plane handled by the LiveKit client SDK directly (mocked in tests).

## Phase 0 — Outline & Research

See [research.md](./research.md). Resolves every clarify-focus item (C1 SFU
choice, C2 capacity, C3 quality ladders / low-bandwidth policy, C4 TURN/relay,
C5 who-changes-mode + per-participant layout) plus integration patterns
(admission handoff consumption, the socket.io control gateway, role-scoped
token grants, droppedAt ownership, audit-vs-telemetry split).

**Output**: research.md with all decisions, rationale, and alternatives recorded.

## Phase 1 — Design & Contracts

- **data-model.md** — `MediaSession`, `ParticipantMediaState`, enums
  `MediaRoomMode`/`MediaConnectionState`/`MediaParticipantRole`; fields,
  relations, indexes, tenant scoping; the additive `droppedAt` write; state
  machine for the participant media lifecycle (FR-033).
- **contracts/** — control endpoints (token mint, room state/roster, host mode
  change, leave) with method/path/DTO shapes and typed error codes including
  403/409 semantics; the `/session` socket.io event catalog (push-only).
- **quickstart.md** — env setup, migration, contract regen, gate commands, and
  the test matrix (including the negative/critical paths) to exercise the feature
  locally without a live SFU.
- **Agent context** — refresh the managed Spec Kit block in `CLAUDE.md` to point
  at this plan.

**Output**: data-model.md, contracts/*, quickstart.md, updated agent context.

## Phase 2 — Task planning approach

`/speckit-tasks` will derive a dependency-ordered `tasks.md`. Per the feature's
tasks note: **first task = finalize the SFU decision (spike)** — already resolved
in research.md (LiveKit self-hosted in-region behind `MediaServerPort`), so the
spike becomes "scaffold the port + `LocalLiveKitAdapter` + token-grant mapping".
Then: shared/audit/rbac catalog extensions → Prisma migration + client regen →
control-plane token mint (admission-gated, role-scoped) + audit → `/session`
gateway + roster/control-state propagation → REST room-state/roster/leave →
host-authoritative mode change (guarded LWW) + audit → reconcile sweeper +
droppedAt loop with 003 → capacity/telemetry seams → frontend pre-join device
test → frontend live room (controls, layout, quality, reconnect, low-bandwidth,
noise suppression) → admin observation surface → contract regen + gates.
**Mark reconnect/low-bandwidth and admission-gated access as critical-path with
tests** (incl. negative paths).

## Progress Tracking

- [x] Phase 0 — research.md generated (all clarify-focus items resolved)
- [x] Phase 1 — data-model.md, contracts/, quickstart.md generated
- [x] Phase 1 — agent context (CLAUDE.md SpecKit block) updated
- [x] Constitution Check — PASS pre-design and re-checked post-design (no exceptions)
- [ ] Phase 2 — tasks.md (created by /speckit-tasks, not this command)
