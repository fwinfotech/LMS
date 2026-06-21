# Implementation Plan: Screen Sharing & Visual Collaboration

**Branch**: `005-screen-share` | **Date**: 2026-06-11 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `specs/005-screen-share/spec.md`

## Summary

Feature 005 turns the live room (004) into a place where people can **show**, not
just talk. It adds **screen sharing** (full screen, a single window, or a single
browser tab) and the **visual-collaboration controls** around it: who may share
(default-deny), how a non-authorized participant **requests** to share and the
host **grants/denies**, the **one-active-share** invariant with deterministic
**takeover**, host-authoritative **presenter spotlight**, and per-viewer **content
pinning**. Every trust-relevant share action is **recorded** so the session's
share history can be reconstructed and proven.

**Two planes, exactly as 004.** The **media plane** is the same self-hosted
in-region LiveKit SFU; the participant's device captures the screen locally with
`getDisplayMedia()` and publishes a *screen-share track* (a second, distinct
track from the camera) into the room. The **control plane** is the NestJS backend:
it is authoritative for the **share-permission state** (who may share now), runs
the **request → grant/deny** flow, enforces **one active share at a time**,
broadcasts the **spotlight** target, and records every share action. **A
participant can never publish a share track without the control plane authorizing
them** — the right to publish a *share* is a separately-authorized capability
layered on 004's admission-gated, role-scoped media credential (default-deny,
Articles I/VI).

**This feature EXTENDS 004's MediaModule and reuses its seams** — it does not
re-define camera/mic, devices, reconnect/degradation, roster, room modes, the
base credential, the room-level spotlight pattern (built on 004's host-
authoritative room-mode model), or the per-viewer-layout/pin pattern. Concretely
it reuses: the `/session` push-only socket.io gateway (`SessionRealtimePort`); the
in-handler token-verification + org-claim-scoped raw-Prisma pattern for public
surfaces (and `TenantPrismaService` for the staff observation surface); the
`AuditRecorder` port (Article XIV); the `MediaServerPort` token-mint seam; the
`MediaParticipantRole` credential model; the `AppException` typed-error envelope;
and the `@nestjs/schedule` reconcile sweeper pattern (to clear a phantom share on
presenter drop).

**New control surface** is a small set of REST endpoints under `/session`
(host/participant share controls) plus four new push events on the existing
`/session` gateway. New persistence is **additive only**: a `ScreenShareState`
(the per-room share context: permission policy, spotlight target, concurrency
limit), a `ScreenShareGrant` (a host-granted, revocable standing per-participant
share permission — the durable basis for default-deny start authorization and the
record of a granted request), a `ScreenShareEvent` (the append-only share
lifecycle/audit-feeding row: start/stop/request/grant/deny/revoke/takeover/spotlight
+ content type), and three enums. No existing model is rewritten. The per-vertical default of *who may share*
is read through a new **template-policy port** (owned by 011; safe **host-only**
default tonight). Whether the share is captured by a recording rides a **recording
seam** (008/012; safe default: **not recorded, sharing never blocked**).

## Technical Context

**Language/Version**: TypeScript 5.9 (repo strict config — `strict`,
`noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `noImplicitOverride`,
`useUnknownInCatchVariables`, `verbatimModuleSyntax`; **no `any`**). Node.js 24 LTS.

**Primary Dependencies**: NestJS 11 (ESM, NodeNext) · `@nestjs/websockets` +
`@nestjs/platform-socket.io` + `socket.io` (present; the 004 `/session` gateway
is extended, no new gateway) · `livekit-server-sdk` (present — the screen-share
publish capability is added to the existing token-grant mapping) · Prisma 7.8 +
`@prisma/adapter-pg` · `@nestjs/swagger` → OpenAPI 3.1 · `class-validator` /
`class-transformer` DTOs + Zod for external payloads · `jose` (existing
`TokenService`) · Pino structured logs. Frontend: React 19 + Vite, react-router
v7, TanStack Query v5 (share **control** endpoints only) over `@repo/api-client`,
`socket.io-client` (present), `livekit-client` (present — `getDisplayMedia` screen
capture + screen-share track publish, **not** via TanStack Query), react-i18next
(en + hi). No new runtime dependency is introduced.

**Storage**: PostgreSQL 17 via Prisma. **Additive models only**: `ScreenShareState`
(1:1 with `MediaSession`), `ScreenShareGrant` (revocable per-participant share
permission), `ScreenShareEvent` (append-only history), and enums
`ScreenSharePermissionMode`, `ScreenShareContentType`, `ScreenShareEventType`. No
existing model is rewritten; `MediaSession`/`ParticipantMediaState` are unchanged.
See [data-model.md](./data-model.md).

**Testing**: Vitest 4. API: black-box over a booted Nest app
(`apps/api/test/helpers.ts`), the SFU mocked at the `MediaServerPort` boundary,
the realtime gateway overridden with the recording `SessionRealtimePort` adapter
(the 004 approach — the suite opens no socket), and the template-policy port bound
to a stub. Web/admin: Vitest + @testing-library/react, HTTP mocked with MSW from
the OpenAPI contract; the LiveKit client SDK (incl. `getDisplayMedia`) mocked at
the `lib/livekit` boundary; no live socket, no live media.

**Target Platform**: Linux server (API) + modern evergreen browsers (web/admin
SPA). `getDisplayMedia` is the browser screen-capture mechanism. Media residency:
AWS Mumbai (in-region SFU; the share track traverses the same in-region plane).

**Project Type**: Web application — NestJS control-plane API + two React SPAs in
the existing pnpm monorepo. Matches the established `apps/api`, `apps/web`,
`apps/admin`, `packages/*` layout; the API change lives inside the existing
`apps/api/src/media/` module (it is a 004 extension).

**Performance Goals**: Share start/stop and share-control deltas propagate to all
entitled participants within a few seconds (SC-009), the 004 control-plane budget.
The actual screen-share frames ride the SFU media plane (not the API). Permission
checks and the one-active-share resolution are sub-request DB operations (guarded
compare-and-set; no network in the default adapters).

**Constraints**: Default-deny on every share-start, request-grant, spotlight, and
**share-track publish** path (Articles I/VI) — enforced at the control plane, not
the UI. The one-active-share invariant must hold under contention (deterministic
single winner; never two simultaneous shares — Article XII). Host override always
wins. Tenant isolation at the data-access layer on every share-state, request,
spotlight, and record surface (Article VII). DPDP residency: share state, records,
and the share media stay in-region; no shared-content bytes are captured or stored
by this feature (Article IV). Server-authoritative share state; clients never own
share-control truth (Articles X/XIII).

**Scale/Scope**: **MVP slice** — screen share (screen/window/tab) + host
permission control (grant/revoke/general policy/stop-any) + the one-active-share
invariant with takeover + control-plane publish authorization + full audit
coverage (US1, US2, US6, US7). **V1 slice** — request-to-share grant/deny/cancel
(US3), presenter spotlight (US4). **P3** — per-viewer content pinning (US5, a
client-only personal-view control; no audit). **Out of scope (documented,
unimplemented)**: annotation/collaborative overlays (V2, engine-data-channel-
gated — the event model is *designed to accommodate* it, FR-034); system-audio
share, multi-monitor pick beyond the OS picker, remote control, built-in
whiteboard. Cross-feature seams: 011 template default-permission, 008/012
recording+consent, 009 audit backbone, 013 timeline — all consumed via ports /
the existing recording interface with safe defaults.

## Constitution Check

*GATE: evaluated before Phase 0 and re-checked after Phase 1 design. Result:
PASS — no exceptions required (the audit-store-via-port reuse is the already-
recorded Article XIV exception inherited from 001).*

| Article | Verdict | How this plan complies |
|---|---|---|
| **I — Security by default** | PASS | Sharing is default-deny: only an authorized role may share (host always; others only when the room's share-permission state authorizes them), and the **right to publish a share track is granted at the control plane** — a participant the control plane has not authorized cannot publish even if their client tries (FR-005/FR-006). The room's initial permission state is the safe **host-only** default unless the template seam supplies a vertical default; an insecure change (allow-all participant sharing) is a deliberate, **recorded** host action — never a silent default. |
| **II — Niche-aware UX** | PASS | The default of *who may share* is carried per vertical from the meeting's template (e.g. education instructor-only) via the template-policy port (011); labels/prompts for share controls adapt per vertical through the template/i18n seam (FR-009/FR-032). The underlying share model is identical across verticals (relabel = i18n only). |
| **III — Low-friction joining** | PASS | No new join friction. A participant who can already be in the room (001/002/003/004) shares or requests-to-share with their existing identity; no extra account. Sharing is never mandatory; requesting is one action. |
| **IV — Compliance posture first (DPDP)** | PASS | The share track traverses the same self-hosted in-region SFU; **no shared-content bytes are captured or stored here** (FR-031). Whether a share is recorded — and any consent that requires — is governed by 008/012 through a seam, with a safe default of *not recording* and *not blocking sharing* on recording-consent grounds (Article VIII preserved by deferring to the owning feature). Per-viewer pin is PII-free telemetry, not stored as content. |
| **V — Workflow over bloat** | PASS | Every capability maps to delivering a session (present a document/demo) or proving compliance (share is accountable). Annotation/overlays are explicitly **not built** (V2) to keep the slice focused; system-audio/remote-control/whiteboard are out of scope. |
| **VI — Least privilege / default-deny** | PASS | Share permission is least-privilege: host-only by default; per-participant grants are explicit and revocable; the general "allow participants to share" policy is host-set. A non-authorized share-start, a non-host spotlight attempt, and an unauthorized publish are **denied with a clear reason and recorded** (FR-005/FR-019/FR-006). Ambiguity resolves to deny + audit. |
| **VII — Multi-tenant isolation** | PASS | `ScreenShareState`, `ScreenShareGrant`, and `ScreenShareEvent` are tenant-scoped (`organizationId`) and added to `TENANT_OWNED_MODELS` so the tenant client auto-scopes them; public surfaces use the org-claim-scoped raw client (the 004 split), the staff surface uses `TenantPrismaService`. No share state/grant/record of one org is visible or actionable by another (FR-028/SC-010). |
| **VIII — Privacy & consent first-class** | PASS (seam) | This feature authors/stores no consent. Whether the shared content is recorded (which is what would trigger a recording consent) is governed by 012 via the recording seam; this feature honors the gate when present and never records content itself. Recorded as a deferred dependency. |
| **IX — Data minimization & retention** | PASS | The share tables store operational/lifecycle state only — permission policy, presenter identity, content **type** (screen/window/tab — never the content), spotlight target, event timestamps. No frames, no thumbnails, no titles. Retention follows the meeting/session policy (owned by 009/policy features). |
| **X — Server-authoritative scheduling** | PASS | The control plane is the single authority for share state; the one-active-share resolution and takeover are server-side guarded compare-and-set (idempotent, deterministic single winner). A presenter who drops has their active share cleared by the **existing 004 reconcile sweeper** (extended to end a phantom share), server-side and idempotent. Clients never own share truth. |
| **XI — Contract-first API** | PASS | All share-control endpoints are NestJS controllers with `@nestjs/swagger` → OpenAPI 3.1; `@repo/api-client` is regenerated and committed; frontends consume the generated client only. The four new socket events are documented in [contracts/screen-share-realtime.md](./contracts/screen-share-realtime.md) (socket.io is outside the OpenAPI HTTP contract by nature — the doc is the contract, as 003/004 did). |
| **XII — Idempotency & safe retries** | PASS | Start/stop/grant/deny/revoke/spotlight are guarded compare-and-set returning typed `409` on an incompatible transition (e.g. granting an already-cancelled request, starting when not authorized, two concurrent starts) — never silently coerced. A duplicate stop is an idempotent no-op. The one-active-share takeover is a single transaction that ends the prior and starts the new atomically. |
| **XIII — Observability** | PASS | Every share-control request carries the `x-correlation-id` (existing middleware) and that id is stamped on the emitted record and the broadcast delta; logs are structured Pino with PII/secret redaction. `console.log` is not used. |
| **XIV — Tamper-evident audit log** | PASS (recorded exception inherited) | Every trust-relevant share action (start w/ content type, stop, request, grant, deny, revoke, takeover, spotlight change, **denied** unauthorized share/spotlight) is emitted through the existing `AuditRecorder` port — the recorded Article XIV exception from 001 (Postgres-backed until 009's hash-chained backbone lands; no event lost). Routine **per-viewer pin/unpin is telemetry, not audit** (FR-030, the 004 audit-vs-telemetry split). The append-only `ScreenShareEvent` row carries the data 013 needs to place each action on the session timeline. |
| **XV — Tests are mandatory** | PASS | Critical paths get negative tests: unauthorized share blocked + recorded; client-side publish-bypass refused at the control plane; host grant→share, revoke→cannot, host stop-any wins; request grant/deny/cancel; **one-active-share contention never yields two shares**; non-host spotlight denied + recorded; per-viewer pin isolation; tenant isolation; presenter-drop clears the share; audit coverage + append-only. Listed in [quickstart.md](./quickstart.md) and Phase 1. |
| **XVI — Reproducible migrations & builds** | PASS | One additive Prisma migration (`pnpm --filter @repo/database migrate:dev -- --name screen_share`), filed as `20260611150603_screen_share`. **Ordering constraint:** because `ScreenShareState` has a 1:1 FK to `MediaSession` (feature 004) and `ScreenShareEvent` uses the `AuditActorType` enum (feature 001), this migration's timestamp prefix MUST sort *after* 004's `20260611150602_media_session` so a clean `prisma migrate deploy` applies them in dependency order. (Fix round 1: the migration was originally filed as `20260611124451_screen_share` — an earlier timestamp than the 004 table it depends on, because 004/005 were developed with overlapping timelines — which made a fresh `migrate deploy` fail with `relation "MediaSession" does not exist`; it was re-timestamped to 150603 and verified with a fresh-DB `prisma migrate deploy` of all six migrations.) No non-declarative SQL is required for 005 (the append-only enforcement on the audit store is 009's; `ScreenShareEvent` is append-only by service convention now, hardened by 009). |
| **XVII — Type safety & boundary validation** | PASS | Strict TS, no `any`. Every external boundary validated: class-validator DTOs (global ValidationPipe whitelist+forbidNonWhitelisted) for HTTP; explicit in-handler validation of the socket payloads (none mutate); `@ApiProperty({ type })` is explicit (tsx/esbuild emit no decorator metadata — repo gotcha). |
| **XVIII — Quality gates** | PASS | `pnpm -r typecheck && pnpm -r lint && pnpm -r test && pnpm -r build` must be green; contract regen (`@repo/api-client generate`) is part of the change. |
| **XIX — Generated clients only** | PASS | web/admin call `@repo/api-client` exclusively for share-control endpoints; no bespoke fetch layer. The LiveKit media SDK (`getDisplayMedia` + screen-share track publish) is the media-plane transport, not an API client — used directly (the plan prompt's explicit design). |
| **XX — Frontend testing & contract-driven mocks** | PASS | Share-control UI (picker affordance, request-to-share, host grant/deny prompts, spotlight, pin) has Vitest + RTL tests; HTTP is mocked via MSW generated from OpenAPI (single layer); the LiveKit client incl. `getDisplayMedia` is mocked at the `lib/livekit` module boundary so no real screen capture runs in tests; frontend work can start against MSW before endpoints are wired. |

**Cross-cutting**: Accessibility (WCAG 2.2 AA) — every share control (start/stop,
request, grant/deny, spotlight, pin) is keyboard-operable; "X is sharing / is
spotlighted" carries a **non-color cue** (icon + text, not color alone); when
content is spotlighted/pinned the focus change is announced to assistive
technology (FR-033/SC-013). i18n — all participant-facing share strings are en+hi
keys (FR-032). Default-deny — every ambiguous share/spotlight permission resolves
to denial plus an audit event.

**No Complexity Tracking entries** — the design introduces no constitution
deviation. The screen-share publish capability is layered on the existing 004
credential model (not a new auth scheme); the audit-store-via-port reuse is the
already-recorded Article XIV exception from 001.

## Deferred dependencies (build-order seams)

This feature is number 005; capabilities owned by higher-numbered features are
consumed via ports with safe defaults and recorded here. The strict numeric build
order (001→019) is respected: nothing a later feature owns is built here.

**Consumed seams (depend on a port / the existing interface; safe default; no live build tonight):**

- **004 media control plane (inbound, REAL — already built):** this feature
  **extends** 004. It reuses the `/session` socket.io gateway + `SessionRealtimePort`
  (adds four push events), the `MediaServerPort` token-mint seam (adds the
  screen-share publish capability to the existing role→grant mapping), the
  `MediaParticipantRole` credential model, the room-level **spotlight** pattern
  built on 004's host-authoritative room-mode/`MediaModeService` model, the
  per-viewer-layout/**pin** pattern (client-only, like 004's personal layout), and
  the reconcile sweeper (extended to clear a phantom share). 004 is authoritative
  for "who is in the room"; this feature adds "who may share / who is sharing".
- **011 per-vertical default share permission via `TemplateSharePolicyPort`:**
  the default of *who may share* (e.g. education instructor-only) and niche
  labels/prompts are supplied by the meeting's template. Default
  `HostOnlySharePolicyAdapter` returns the safe **host-only** default with no
  per-participant pre-grants (mirroring 002's `UnlimitedPlanLimitsAdapter` /
  003's `UnlimitedRoomCapacityAdapter` / 004's `UnlimitedMediaCapacityAdapter`
  shape). When 011 lands it replaces the binding without changing the interface;
  a host's later explicit change always overrides the default and is recorded.
- **008/012 recording + consent via `ShareRecordingPort`:** whether an active
  share is captured by a recording, and any consent that requires, is owned by
  008 (recording) and 012 (consent). Default `NoRecordingShareAdapter` reports
  *no recording active* and *sharing not gated on recording consent* (safe default
  — the spec's explicit boundary). This feature **surfaces share state** to the
  port (so 008 can capture when present) and **honors the consent gate when the
  port says one applies**; it never captures/stores shared content and never
  blocks sharing on recording-consent grounds itself. A `recordingActive`-style
  flag already exists on the 004 room DTO (reserved 008 seam); the share surfaces
  reuse it. Documented, not implemented.
- **009 audit backbone:** emit via the existing `AuditRecorder` (Postgres-backed
  recording interface, the recorded Article XIV exception from 001). When 009
  lands, the same `screen_share.*` events flow through the hash-chained store
  unchanged. The new actions are added to the shared `SCREEN_SHARE_ACTIONS`
  catalog and the recorder's runtime allowlist.
- **013 session timeline (outbound seam):** `ScreenShareEvent` rows carry actor,
  target, action, content type, before/after, timestamp, and correlation id — the
  exact data 013 needs to place share start/stop within the chronological session
  timeline. This feature does not build the timeline view; it provides the data.
- **007 breakout scoping (future):** at MVP screen share operates in the **main
  room** (004). Share actions are recorded against the room in which they occur;
  when breakouts (007) land, share scoping within a breakout is governed by 007 —
  this feature assumes no cross-breakout sharing and reshapes nothing for it.

**Owned capability this feature provides (no earlier feature stubbed screen share):**

- 005 is the first feature to own screen sharing. The `recordingActive` field 004
  reserved on the room DTO remains 008's to drive; this feature reads it through
  the `ShareRecordingPort` rather than driving it. No earlier-feature stub is
  *replaced* by 005 (unlike 004→003's `droppedAt`); the seams above are all
  forward (later-feature-owned) dependencies consumed with safe defaults.

## Project Structure

### Documentation (this feature)

```text
specs/005-screen-share/
├── plan.md              # This file
├── research.md          # Phase 0 — decisions + rationale + alternatives (clarify-focus items + integration patterns)
├── data-model.md        # Phase 1 — Prisma additions: models, enums, relations, indexes, scoping, state machines
├── quickstart.md        # Phase 1 — how to exercise the feature + verify locally (test matrix)
├── contracts/           # Phase 1 — endpoint + realtime-event contracts
│   ├── README.md
│   ├── screen-share-permission.md  # host grant/revoke/general policy; request-to-share grant/deny/cancel
│   ├── screen-share-session.md     # start/stop share, spotlight, share-state read
│   ├── screen-share-realtime.md    # /session socket.io events added for share (push-only)
│   └── errors.md                   # typed error codes incl. 403/409 semantics
├── spec.md              # Input
└── tasks.md             # Phase 2 — created by /speckit-tasks (NOT here)
```

### Source Code (repository root) — matches the existing scaffold

```text
apps/api/src/
├── media/                              # EXTEND the 004 MediaModule (this feature is a 004 extension)
│   ├── media.module.ts                 # EXTEND: register share controllers + ShareService + new ports
│   ├── screen-share.controller.ts      # NEW — PUBLIC token-verified: start/stop share, spotlight, share-state read, request/cancel
│   ├── screen-share-admin.controller.ts# NEW — host permission control surface (grant/revoke/general policy) — token-verified host
│   ├── screen-share.service.ts         # NEW — permission state, one-active-share + takeover, start/stop, audit, realtime publish
│   ├── screen-share-request.service.ts # NEW — request-to-share grant/deny/cancel flow (V1)
│   ├── screen-share-spotlight.service.ts# NEW — host-authoritative spotlight (mirrors media-mode.service LWW) (V1)
│   ├── screen-share.mappers.ts         # NEW — the single DTO projection point for share state/events
│   ├── media.gateway.ts                # EXTEND: 4 new push emitters (share_state/share_started/share_stopped/share_request)
│   ├── session-realtime.port.ts        # EXTEND: add the 4 share push methods to SessionRealtimePort
│   ├── session-realtime.noop.ts        # EXTEND: no-op the 4 new methods
│   ├── session-reconcile.sweeper.ts    # EXTEND: when a presenter row goes DISCONNECTED, clear an active share (phantom-share)
│   ├── media-server.port.ts            # EXTEND: add canPublishScreenShare to the grant + mint (separately-authorized capability)
│   ├── template-share-policy.port.ts   # NEW — TemplateSharePolicyPort + HostOnlySharePolicyAdapter (011 seam)
│   ├── share-recording.port.ts         # NEW — ShareRecordingPort + NoRecordingShareAdapter (008/012 seam)
│   └── dto/
│       ├── screen-share.dto.ts         # NEW — share-state, start/stop, spotlight, permission, request DTOs (+ wire enums)
│       └── session-events.dto.ts       # EXTEND — share delta payload shapes (shared with gateway)
├── audit/
│   └── screen-share-events.ts          # NEW — typed share audit-event constructors (mirror media-events.ts)
└── config/env.ts                       # EXTEND — SCREEN_SHARE_MAX_CONCURRENT (default 1), SCREEN_SHARE_AUTO_SPOTLIGHT default

apps/api/test/                          # NEW black-box specs (see quickstart.md for the matrix)
├── us1-screen-share-lifecycle.spec.ts      ├── us6-one-active-share.spec.ts
├── us2-share-permission-control.spec.ts    ├── us7-share-audit-coverage.spec.ts
├── us3-request-to-share.spec.ts            ├── screen-share-publish-authz.spec.ts  # control-plane publish default-deny
├── us4-presenter-spotlight.spec.ts         ├── screen-share-tenant-isolation.spec.ts
└── us5-content-pin.spec.tsx (web)          └── screen-share-template-seam.spec.ts

packages/database/prisma/
└── schema.prisma                       # EXTEND — additive: ScreenShareState, ScreenShareGrant, ScreenShareEvent, 3 enums

packages/database/src/
├── tenant.ts                           # EXTEND — add ScreenShareState, ScreenShareGrant, ScreenShareEvent to TENANT_OWNED_MODELS
└── index.ts                            # EXTEND — re-export the new models + enums

packages/shared/src/
├── audit.ts                            # EXTEND — add SCREEN_SHARE_ACTIONS catalog + union member
└── index.ts                            # EXTEND — re-export SCREEN_SHARE_ACTIONS / ScreenShareAction

apps/api/src/audit/audit-recorder.service.ts  # EXTEND — widen KNOWN_ACTIONS with SCREEN_SHARE_ACTIONS
apps/api/src/common/error-codes.ts            # EXTEND — add share error codes (SHARE_NOT_PERMITTED, etc.)

packages/api-client/src/schema.ts       # REGENERATE + commit (openapi-typescript)

apps/web/src/
├── pages/session/
│   ├── room.tsx                        # EXTEND — share controls: picker, presenter spotlight UI, pin, request-to-share, host grant/deny
│   └── screen-share.test.tsx           # NEW — RTL + MSW + mocked livekit getDisplayMedia
├── hooks/
│   ├── use-screen-share.ts             # NEW — TanStack Query: start/stop, spotlight, permission, request (control endpoints)
│   ├── use-session-socket.ts           # EXTEND — handle the 4 new share push events → cache invalidation
│   └── use-livekit-room.ts             # EXTEND — publish/unpublish the screen-share track; expose active share track + pin (client-only)
├── lib/
│   └── livekit.ts                      # EXTEND — getDisplayMedia screen-capture + screen-share track publish/unpublish (mockable)
└── locales/{en,hi}.ts                  # EXTEND — session.share.* i18n keys (niche-aware via template seam later)

apps/admin/src/
└── pages/sessions/…                    # EXTEND (read-only) — staff view may surface "who is sharing / spotlight" from share-state read
```

**Structure Decision**: Web application in the existing pnpm monorepo. Because
005 **extends** feature 004, the API change lives **inside the existing
`apps/api/src/media/` module** (new controllers/services/ports/DTOs added
alongside 004's; the `/session` gateway, `SessionRealtimePort`, sweeper, and
`MediaServerPort` are extended, not duplicated). This mirrors the feature-003 →
004 relationship at the module level and keeps the audited control surface
coherent (room-level spotlight is audited like room mode; per-viewer pin is
client-only telemetry like 004's personal layout). The frontend mirrors the 004
session room: share **control** state over TanStack Query + `@repo/api-client`,
real-time via the existing session socket hook that invalidates the cache, and the
**media plane** (screen capture + share-track publish) handled by the LiveKit
client SDK directly (mocked in tests).

## Phase 0 — Outline & Research

See [research.md](./research.md). Resolves every clarify-focus item (C1 one vs
multiple concurrent shares; C2 per-vertical default share permission; C3 recording
capture + consent interaction 008/012; C4 annotation scope when it lands) plus the
feature-specific standing-decision questions (extends-004 boundary; audit vs
telemetry + 009/013 seam; control-plane publish enforcement) and the integration
patterns (the share-track publish capability on the credential, the one-active-
share/takeover algorithm, the spotlight-on-share policy, the phantom-share sweep).

**Output**: research.md with all decisions, rationale, and alternatives recorded.

## Phase 1 — Design & Contracts

- **data-model.md** — `ScreenShareState` (1:1 with `MediaSession`),
  `ScreenShareGrant` (revocable per-participant share permission),
  `ScreenShareEvent` (append-only), enums `ScreenSharePermissionMode`,
  `ScreenShareContentType`, `ScreenShareEventType`; fields, relations, indexes,
  tenant scoping; the permission state machine (none→requested→granted/denied) and
  the share state machine (idle→active→idle with takeover); the additive
  `TENANT_OWNED_MODELS` entries; the annotation-extensibility note (FR-034).
- **contracts/** — share-control endpoints (start/stop share, spotlight,
  share-state read, host grant/revoke/general policy, request-to-share
  grant/deny/cancel) with method/path/DTO shapes and typed error codes including
  403 (default-deny: not permitted to share / not host) and 409 (invalid
  transition: another participant is sharing / request not pending) semantics; the
  four new `/session` push events (push-only).
- **quickstart.md** — env setup, migration, contract regen, gate commands, and
  the test matrix (including the negative/critical paths — unauthorized share,
  publish-bypass, one-active-share contention, non-host spotlight, tenant
  isolation, presenter-drop) to exercise the feature locally without a live SFU.
- **Agent context** — refresh the managed Spec Kit block in `CLAUDE.md` to point
  at this plan.

**Output**: data-model.md, contracts/*, quickstart.md, updated agent context.

## Phase 2 — Task planning approach

`/speckit-tasks` will derive a dependency-ordered `tasks.md`. Per the feature's
tasks note — **MVP = share + host permission control; spotlight + request-to-share
= V1; annotation = V2 spike (not built)** — the ordering is: shared/audit/error-
code catalog extensions (`SCREEN_SHARE_ACTIONS`, error codes) → Prisma migration
(`ScreenShareState`/`ScreenShareGrant`/`ScreenShareEvent` + enums) + `TENANT_OWNED_MODELS` +
client regen → extend `MediaServerPort` grant with the screen-share publish
capability → control-plane share permission state + start/stop + **one-active-
share/takeover** (guarded CAS) + audit (**MVP, critical-path, with negative +
contention tests**) → extend the `/session` gateway + `SessionRealtimePort` with
the share push events → host permission control (grant/revoke/general policy,
host stop-any) + audit (**MVP, critical-path**) → template-policy + recording
ports with safe defaults → request-to-share grant/deny/cancel (**V1**) →
host-authoritative spotlight (guarded LWW, mirrors mode change) (**V1**) → extend
the sweeper to clear a phantom share on presenter drop → frontend: `lib/livekit`
getDisplayMedia + share-track publish, `use-screen-share` control hooks, room
share controls (picker, spotlight, request-to-share, host grant/deny prompts),
per-viewer **pin** (client-only, **P3**) → admin read surface → contract regen +
gates. **Mark control-plane publish authorization, the one-active-share invariant,
and audit coverage as critical-path with negative tests.**

## Progress Tracking

- [x] Phase 0 — research.md generated (all clarify-focus items resolved)
- [x] Phase 1 — data-model.md, contracts/, quickstart.md generated
- [x] Phase 1 — agent context (CLAUDE.md SpecKit block) updated
- [x] Constitution Check — PASS pre-design and re-checked post-design (no exceptions)
- [ ] Phase 2 — tasks.md (created by /speckit-tasks, not this command)
