# Implementation Plan: Breakout Rooms & Session Segmentation

**Branch**: `007-breakouts` | **Date**: 2026-06-12 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `specs/007-breakouts/spec.md`

## Summary

Feature 007 lets a host **split one live session (004) into private media sub-rooms
and bring everyone back** — the everyday "break into groups" move, made safe for
regulated work (a confidential attorney-client side-room, a therapy private moment,
timed group work). Each breakout is a **private media sub-room of the parent room**;
moving a participant **re-issues a short-lived, role-scoped media credential scoped
to the target room** (reusing 004's admission-gated `MediaServerPort` credential
model per sub-room). The server is authoritative for **who is a member of which
room**, runs an **idempotent server-authoritative timer** (Article X) that drives
auto-return, enforces **membership-scoped confidentiality with no invisible
observation**, carries a **breakout-scoped chat channel** (reusing 006), and
**records every breakout action**.

**MVP** = create + name rooms, assign/move (incl. back to main), return-all, and
full audit. **V1** = simple group auto-assignment (even distribution + supplied
grouping), the timed breakout with closing-warning + idempotent auto-return,
breakout-scoped chat (the 006 seam), and policy inheritance (recording/consent/
sharing carry down via the owning features' seams). **V2 (designed-for, not built)**
= breakout templates and conditional/rule-based or self-selection assignment.

**This feature is a 004 *sibling* module** (the feature-006 `ChatModule` pattern, not
a `MediaModule` extension): a new `BreakoutModule` under `apps/api/src/breakout/`
imports `MediaModule` to reuse the **`MediaServerPort`** token-mint seam and the
exported **`SESSION_REALTIME_PORT`** (the push-only `/session` socket.io gateway), and
reuses `AuditRecorder` (Article XIV), the `AppException` typed-error envelope, the
in-handler token-verification + `org`-claim-scoped raw-Prisma pattern for public
surfaces (and `TenantPrismaService` for the staff read), and the `@nestjs/schedule`
+ `SKIP LOCKED` idempotent-sweeper pattern (for the timer). New persistence is
**additive only**: `BreakoutSession` (1:1 with `MediaSession` — open/closed + the
timer), `BreakoutRoom` (a named sub-room), `BreakoutMembership` (the
server-authoritative placement), `BreakoutEvent` (the append-only lifecycle/
membership/observation record feeding 013), and four enums. No existing model is
rewritten. Breakout chat rides a **`BreakoutChatScopePort`** (006; safe no-op
default); recording/consent/sharing **inheritance** rides read-through seams
(008/012/005; safe non-weakening defaults); breakout actions emit through the
existing recording interface (009 owns the durable hash-chained store).

## Technical Context

**Language/Version**: TypeScript 5.9 (repo strict config — `strict`,
`noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `noImplicitOverride`,
`useUnknownInCatchVariables`, `verbatimModuleSyntax`; **no `any`**). Node.js 24 LTS.

**Primary Dependencies**: NestJS 11 (ESM, NodeNext) · `@nestjs/schedule` (the
breakout-timer `@Cron` sweeper — already mounted app-wide) · `@nestjs/websockets` +
`@nestjs/platform-socket.io` + `socket.io` (the 004 `/session` gateway is **reused
via the exported `SessionRealtimePort`**, no new gateway) · `livekit-server-sdk` (the
per-breakout, room-scoped credential mints through the **existing** `MediaServerPort`
— no new SFU code) · Prisma 7.8 + `@prisma/adapter-pg` · `@nestjs/swagger` → OpenAPI
3.1 · `class-validator` / `class-transformer` DTOs + Zod for external payloads ·
`jose` (existing `TokenService`) · Pino structured logs. Frontend: React 19 + Vite,
react-router v7, TanStack Query v5 (breakout **control** endpoints) over
`@repo/api-client`, `socket.io-client` (the existing session socket hook), `livekit-client`
(leave source room / join target room with the new token, **not** via TanStack
Query), react-i18next (en + hi). **No new runtime dependency is introduced.**

**Storage**: PostgreSQL 17 via Prisma. **Additive models only**: `BreakoutSession`
(1:1 with `MediaSession`), `BreakoutRoom`, `BreakoutMembership`, `BreakoutEvent`, and
enums `BreakoutSessionStatus`, `BreakoutRoomStatus`, `BreakoutMemberRole`,
`BreakoutEventType`. No existing model is rewritten; only back-relations are added to
`Organization`/`MediaSession`/`GuestIdentity`. See [data-model.md](./data-model.md).

**Testing**: Vitest 4. API: black-box over a booted Nest app
(`apps/api/test/helpers.ts`), the SFU mocked at the `MediaServerPort` boundary
(default adapter computes a room-scoped token locally — no connection), the realtime
gateway overridden with the recording `SessionRealtimePort` adapter
(`SESSION_REALTIME_ENABLED=false` — the suite opens no socket), the
`BreakoutChatScopePort` and `ConsentInheritancePort` bound to stubs, and the
**timer sweeper invoked directly** (`sweepDueTimers()` with the clock advanced — no
`@Cron` wait). Web/admin: Vitest + @testing-library/react, HTTP mocked with MSW from
the OpenAPI contract; the LiveKit client SDK mocked at the `lib/livekit` boundary; no
live socket, no live media.

**Target Platform**: Linux server (API) + modern evergreen browsers (web/admin SPA).
Media residency: AWS Mumbai (the breakout sub-rooms traverse the same in-region SFU
plane as the parent room — feature 004).

**Project Type**: Web application — NestJS control-plane API + two React SPAs in the
existing pnpm monorepo. Matches the established `apps/api`, `apps/web`, `apps/admin`,
`packages/*` layout; the API change is a new `apps/api/src/breakout/` module (a 004
sibling, mirroring `apps/api/src/chat/`).

**Performance Goals**: A move / assign / return-all takes effect **promptly** —
membership and the target-room credential change within the 004 control-plane budget
(a few seconds end-to-end, SC-002), with the actual media switch on the SFU plane
(not the API). The breakout-timer sweep is a bounded `SKIP LOCKED` batch per minute.
Membership and the one-room-per-participant guards are sub-request DB ops (guarded
compare-and-set; no network in the default adapters).

**Constraints**: Default-deny on every breakout control (open/close/assign/move/
return/auto-assign/timer/observe) — enforced at the control plane, not the UI
(Articles I/VI). Membership-scoped confidentiality enforced **server-side** via the
room-scoped credential + the membership row (never client filtering, FR-015).
No-invisible-observation is structural (a credential is only minted by writing a
roster-visible membership). Server-authoritative, idempotent timer (a missed/
duplicated tick never double-returns/errors/strands — Article X). Tenant + meeting
isolation at the data-access layer on every breakout surface (Article VII). DPDP
residency: all breakout state/records and the breakout media stay in-region (Article
IV). No breakout **content** (media/chat bodies) is exposed by this feature
(FR-018). The no-stranded guarantee is invariant and tested.

**Scale/Scope**: **MVP** — open + name rooms, assign/move (incl. back to main),
return-all, the server-authoritative membership + per-room credentialing, and full
audit coverage (US1, US2, US3, US4 confidentiality+visible-observation). **V1** —
simple group auto-assignment (US5), the timed breakout with idempotent auto-return
(US6), breakout-scoped chat via the 006 seam (US7), and recording/consent/sharing
**inheritance** via the owning-feature seams (US8). **V2 (designed-for, unbuilt)** —
breakout templates and conditional/rule-based + self-selection assignment (FR-011/
FR-027): no partial surface ships. Cross-feature seams: 006 chat scope, 008/012/005
policy inheritance, 009 audit backbone, 013 timeline — all consumed via ports / the
existing recording interface with safe non-weakening defaults.

## Constitution Check

*GATE: evaluated before Phase 0 and re-checked after Phase 1 design. Result: **PASS**
— no exceptions required (the audit-store-via-port reuse is the already-recorded
Article XIV exception inherited from 001; no new deviation).*

| Article | Verdict | How this plan complies |
|---|---|---|
| **I — Security by default** | PASS | Every breakout control is **default-deny**: only the host (and, for observe, a permitted assistant) may act; a non-host attempt is denied with a clear reason and **recorded** (FR-004). A breakout is private to its members **by construction** — the only credential that admits a participant to a breakout's media is a room-scoped token minted **only** by writing a roster-visible membership row (R2/R5); a manipulated client cannot reach a breakout it is not placed in (the SFU rejects a token for a room the grant does not name). Observation is explicit and visible — no silent path exists. |
| **II — Niche-aware UX** | PASS | Breakout labels/prompts ("confidential client room" / "group work" / "challenge group" / "private moment") and which affordances a vertical surfaces are carried per vertical from the meeting's template + i18n (the 011 seam, FR-025); the underlying breakout/membership/credential/timer/record model is identical across verticals (relabel = i18n only). |
| **III — Low-friction joining** | PASS | No new join friction. A participant already in the room (001–004) is **placed** by the host — no extra account, no re-admission (placement is a host action within an already-admitted session, not a new admission, FR / out-of-scope 003). |
| **IV — Compliance posture first (DPDP)** | PASS | Breakout sub-rooms traverse the same in-region SFU as the parent; all breakout state/records stay in-region. The parent's recording/consent/sharing posture **carries down** by default (FR-019) — a sensitive conversation cannot dodge compliance by moving into a breakout. This feature **records membership/actions, never content** (FR-018); content stays owned/access-gated by 006/008. |
| **V — Workflow over bloat** | PASS | Every capability maps to delivering a session (split a class / pull a client aside / time-box group work) or proving compliance (every action audited; observation provable). Templates and conditional/self-selection assignment are **explicitly not built** (V2) to keep the slice focused (FR-011/FR-027); no partial surface ships. |
| **VI — Least privilege / default-deny** | PASS | Host-only breakout controls; an assistant observes only if the 001 permission model permits, and then **visibly**. A non-host control, a non-permitted observe, and a move into a closed room are **denied with a clear reason and recorded** (FR-004/FR-009/FR-016). Ambiguity resolves to deny + audit. |
| **VII — Multi-tenant isolation** | PASS | `BreakoutSession`/`BreakoutRoom`/`BreakoutMembership`/`BreakoutEvent` are tenant-scoped (`organizationId`) and added to `TENANT_OWNED_MODELS` so the tenant client auto-scopes them; public surfaces use the `org`-claim-scoped raw client (the 004 split), the staff surface uses `TenantPrismaService`. No breakout/membership/record of one org **or one meeting** is visible or actionable by another (FR-022/SC-014). |
| **VIII — Privacy & consent first-class** | PASS (seam) | This feature authors/stores **no** consent. A parent consent requirement is **inherited** into a breakout via the `ConsentInheritancePort` (012) — never silently dropped, never captured here; safe non-weakening default when 012 is absent. Recorded as a deferred dependency. |
| **IX — Data minimization & retention** | PASS | The breakout tables store operational/lifecycle state only — room names, membership (who→where, when, by whom), the timer instants, event timestamps. **No** media/chat content, no transcripts. Breakout-chat retention is 006's (the seam). Retention of breakout records follows the meeting/session policy (009/policy features). |
| **X — Server-authoritative scheduling** | PASS | The control plane is the single authority for breakout membership and the timer. The timed auto-return is an **idempotent `@nestjs/schedule` + `SKIP LOCKED` sweeper** (the 006 retention-sweeper pattern): exactly-once via a guarded `status OPEN→CLOSED`, a duplicate tick is a no-op, a **missed tick is recovered** on the next run (claim `timerEndsAt <= now AND OPEN`), bucketed by due-time, heartbeat-logged. Clients never own the countdown. |
| **XI — Contract-first API** | PASS | All breakout-control endpoints are NestJS controllers with `@nestjs/swagger` → OpenAPI 3.1; `@repo/api-client` is regenerated and **committed**; frontends consume the generated client only. The breakout socket events are documented in [contracts/breakout-realtime.md](./contracts/breakout-realtime.md) (socket.io is outside the OpenAPI HTTP contract by nature — the doc is the contract, as 003/004/005/006 did). |
| **XII — Idempotency & safe retries** | PASS | Open/assign/move/return-all/timer are guarded compare-and-set returning typed `409` on an incompatible transition (open-when-open, move-into-closed-room, extend-with-no-timer) — never silently coerced. A duplicate return-all → idempotent `200` no-op; a move to the current room → `200` same placement; the timer firing twice → 0-row no-op. Return-all is a single guarded transaction (close session + return members + close rooms). |
| **XIII — Observability** | PASS | Every breakout-control request carries `x-correlation-id` (existing middleware); that id is stamped on the emitted `AuditEvent`, the `BreakoutEvent`, and the realtime delta. The sweeper logs a per-run heartbeat. Logs are structured Pino with PII/secret redaction; `console.log` is not used. |
| **XIV — Tamper-evident audit log** | PASS (recorded exception inherited) | Every trust-relevant breakout action (open/close, room-created, assign, move source→target, return-all manual + timer-driven, auto-assign with placements, timer set/extend/expire, host/assistant observe-join/leave, and every **denied** control attempt) is emitted through the existing `AuditRecorder` port — the recorded Article XIV exception from 001 (Postgres-backed until 009's hash-chained backbone lands; no event lost). The append-only `BreakoutEvent` row carries the data 013 needs to place each action on the session timeline. Records **membership/actions, never content** (FR-018). |
| **XV — Tests are mandatory** | PASS | Critical paths get negative tests: non-host control denied + recorded; confidentiality isolation (non-member cannot read a breakout) + **silent-monitoring-attempt** negative; visible-observation (observer in the roster + recorded); no-stranded (return-all/auto-return leaves nobody behind, incl. a media-plane-unavailable reconcile case); **idempotent auto-return** (re-run/duplicate/missed-then-recovered tick); move-into-closed-room `409`; tenant + meeting isolation. Listed in [quickstart.md](./quickstart.md) and Phase 1. |
| **XVI — Reproducible migrations & builds** | PASS | One additive Prisma migration (`pnpm --filter @repo/database migrate:dev -- --name breakouts`). **Ordering constraint:** the new models FK to `MediaSession`/`ParticipantMediaState` (004), `GuestIdentity`/`Organization` (001) and use the `AuditActorType` enum (001), so the migration timestamp prefix MUST sort **after** `20260611150602_media_session` (and after the 006 `20260612000000_chat` migration in this branch's history) — target `20260612xxxxxx_breakouts` with `xxxxxx` later than `000000` — so a clean `prisma migrate deploy` applies them in dependency order (the 005 lesson, recorded). No non-declarative SQL is required for 007 (`BreakoutEvent` is append-only by service convention now; hardened by 009's trigger work). |
| **XVII — Type safety & boundary validation** | PASS | Strict TS, no `any`. Every external boundary validated: class-validator DTOs (global `ValidationPipe` whitelist+forbidNonWhitelisted) for HTTP; explicit in-handler validation of the socket subscribe payload (none mutate); `@ApiProperty({ type })` is explicit (tsx/esbuild emit no decorator metadata — repo gotcha). |
| **XVIII — Quality gates** | PASS | `pnpm -r typecheck && pnpm -r lint && pnpm -r test && pnpm -r build` must be green; contract regen (`@repo/api-client generate`) is part of the change. |
| **XIX — Generated clients only** | PASS | web/admin call `@repo/api-client` exclusively for breakout-control endpoints; no bespoke fetch layer. The LiveKit media SDK (leave/join a room with the target credential) is the media-plane transport, not an API client — used directly (the 004/005 design). |
| **XX — Frontend testing & contract-driven mocks** | PASS | The host breakout panel (create/name, assign/move, auto-assign, return-all, timer) and the participant in-breakout banner have Vitest + RTL tests; HTTP is mocked via MSW generated from OpenAPI (single layer); the LiveKit client is mocked at the `lib/livekit` boundary so no real media runs in tests; frontend work can start against MSW before endpoints are wired. |

**Cross-cutting**: Accessibility (WCAG 2.2 AA) — every breakout control is
keyboard-operable; room transitions (moved-to-room, closing-warning/grace,
returning-to-main) are **announced to assistive technology** via an `aria-live`
region, focus is managed across a room transition so a screen-reader user is not lost
when re-credentialed, and nothing relies on color/motion alone (FR-026/SC-015). i18n
— all participant-facing breakout strings are en+hi keys (FR-025). Default-deny —
every ambiguous breakout permission resolves to denial plus an audit event.

**No Complexity Tracking entries** — the design introduces no constitution
deviation. The per-breakout credential is layered on the **existing** 004
`MediaServerPort` (not a new auth scheme); the audit-store-via-port reuse is the
already-recorded Article XIV exception from 001.

## Deferred dependencies (build-order seams)

This feature is number 007; capabilities owned by higher-numbered features are
consumed via ports with safe non-weakening defaults and recorded here. The strict
numeric build order (001→019) is respected: nothing a later feature owns is built
here. Feature 007 owns **no** capability that an earlier feature stubbed (it is the
first to introduce breakouts; 005 already noted "breakout scoping is 007's" and
reshapes nothing for it).

**Consumed seams (depend on a port / the existing interface; safe default; no live build tonight):**

- **004 media control plane (inbound, REAL — already built):** this feature is a 004
  **sibling** (the 006 pattern). It imports `MediaModule` and reuses the
  **`MediaServerPort`** token-mint seam (the per-breakout, room-scoped credential is
  minted through the **existing** adapter — `mintToken({ roomName: <breakout room
  name>, … })`, the same role→grant mapping), the exported **`SESSION_REALTIME_PORT`**
  (`/session` push-only gateway — adds breakout push methods), and the
  server-authoritative-membership + reconcile principle (the breakout membership row
  is the analog of `ParticipantMediaState`). **`MediaModule` must add
  `MEDIA_SERVER_PORT` to its `exports`** so `BreakoutModule` injects the same adapter
  (it already exports `SESSION_REALTIME_PORT`). 004 is authoritative for "who is in
  the room"; this feature adds "which sub-room is each participant in".
- **006 breakout-scoped chat via `BreakoutChatScopePort`:** breakout-scoped private
  messaging is **feature 006's chat scoped to the breakout channel**. 006's
  `ChatChannel` is today 1:1 with `MediaSession` (no per-breakout channel column) —
  wiring real breakout chat needs a **006-owned** additive change (a channel scope/
  kind), which is **006's to make**, not 007's (strict build order; do not rewrite
  006's models). So 007 defines the **port** and ships a safe no-op
  `UnavailableBreakoutChatAdapter` (breakout media/membership work without chat —
  safe degradation, FR-014/US7-AS6). When 006 adds breakout-channel scope, the
  adapter binds without reshaping 007. Membership-scoped delivery reuses the
  gateway's existing per-identity-room `chatPrivate` mechanism.
- **008 recording + 012 consent + 005 sharing — policy inheritance (read-through):**
  a breakout **inherits** the parent's posture and **stores no policy of its own**
  (FR-019/FR-020). Recording rides the 005 `ShareRecordingPort`-style
  `recordingStateFor(meetingId)` (safe default: not recording, never weakening,
  never blocking). Consent rides a new `ConsentInheritancePort` with a default
  `NoConsentInheritanceAdapter` (safe default: no extra gate; 012 owns capture).
  Sharing posture is 005's `ScreenSharePermissionMode` on the parent `ScreenShareState`
  (read for display; no per-breakout sharing control). When 008/012/005 evolve, the
  breakout simply carries the parent posture — full inheritance attaches without a
  per-breakout policy ever existing (the strongest non-weakening guarantee).
- **009 audit backbone:** emit via the existing `AuditRecorder` (Postgres-backed
  recording interface, the recorded Article XIV exception from 001). The new actions
  are added to the shared `BREAKOUT_ACTIONS` catalog and the recorder's runtime
  allowlist (`KNOWN_ACTIONS`). When 009 lands, the same `breakout.*` events flow
  through the hash-chained store unchanged.
- **013 session timeline (outbound seam):** `BreakoutEvent` rows carry actor, target,
  action, source→target room, before/after timer, timestamp, and correlation id — the
  exact data 013 needs to place breakout actions on the chronological session
  timeline. This feature does not build the timeline view; it provides the data.
- **011 niche templates (outbound seam):** breakout labels/prompts and which
  affordances a vertical surfaces are **consumed** via the template/i18n seam
  (FR-025); this feature authors no templates. Until 011 lands, the surfaces use the
  default en+hi keys (no vertical UX delta), exactly as 005/006 did for their
  template seams.

## Project Structure

### Documentation (this feature)

```text
specs/007-breakouts/
├── plan.md              # This file
├── research.md          # Phase 0 — decisions + rationale + alternatives (clarify-focus items + integration patterns)
├── data-model.md        # Phase 1 — Prisma additions: models, enums, relations, indexes, scoping, state machines
├── quickstart.md        # Phase 1 — how to exercise the feature + verify locally (test matrix)
├── contracts/           # Phase 1 — endpoint + realtime-event contracts
│   ├── README.md
│   ├── breakout-lifecycle.md   # open (create+name), read state, create room, auto-assign, close (return-all)
│   ├── breakout-membership.md  # assign, move (incl. back to main), my-placement+credential, observe (visible)
│   ├── breakout-timer.md       # set / extend / clear timer; the idempotent auto-return sweeper
│   ├── breakout-realtime.md    # /session socket.io events added for breakouts (push-only, membership-scoped)
│   └── errors.md               # typed error codes incl. 403/409 semantics + audit linkage
├── spec.md              # Input
└── tasks.md             # Phase 2 — created by /speckit-tasks (NOT here)
```

### Source Code (repository root) — matches the existing scaffold

```text
apps/api/src/
├── breakout/                            # NEW module — a 004 SIBLING (mirrors apps/api/src/chat/)
│   ├── breakout.module.ts               # NEW — imports MediaModule (MediaServerPort + SESSION_REALTIME_PORT), AuditModule, AuthModule, RbacModule; binds the seams
│   ├── breakout.controller.ts           # NEW — PUBLIC token-verified: open, read state, create room, auto-assign, close (return-all)
│   ├── breakout.service.ts              # NEW — lifecycle: open/close, create room, the shared principal/session resolution + ensure helpers
│   ├── breakout-membership.controller.ts# NEW — PUBLIC: assign, move, my-placement (+credential), observe
│   ├── breakout-membership.service.ts   # NEW — assign/move: guarded membership write + target-room credential mint + audit + realtime
│   ├── breakout-return.service.ts       # NEW — the SHARED return-all path (manual close + timer sweeper) — guarded OPEN→CLOSED, no stranded
│   ├── breakout-observer.service.ts     # NEW — visible host/assistant observe-join (OBSERVER membership, recorded)
│   ├── breakout-timer.controller.ts     # NEW — PUBLIC host: set / extend / clear timer
│   ├── breakout-timer.service.ts        # NEW — set/extend/clear the server-authoritative timer (LWW), audit
│   ├── breakout-timer.sweeper.ts        # NEW — @Cron(EVERY_MINUTE) + SKIP LOCKED: closing-warning + idempotent auto-return + parent-end close (Article X)
│   ├── breakout.mappers.ts              # NEW — the single DTO projection point for state/room/membership/event
│   ├── breakout-chat-scope.port.ts      # NEW — BreakoutChatScopePort + UnavailableBreakoutChatAdapter (006 seam)
│   ├── consent-inheritance.port.ts      # NEW — ConsentInheritancePort + NoConsentInheritanceAdapter (012 seam)
│   ├── recording-inheritance.port.ts    # NEW — RecordingInheritancePort + NoRecordingInheritanceAdapter (008 seam; reuses the 005 recording-state shape)
│   └── dto/
│       └── breakout.dto.ts              # NEW — open/assign/move/auto-assign/timer DTOs + state/room/membership/timer DTOs (+ wire enums)
├── media/
│   ├── media.module.ts                  # EXTEND — add MEDIA_SERVER_PORT to `exports` (BreakoutModule injects the SAME adapter)
│   ├── session-realtime.port.ts         # EXTEND — add breakoutState/breakoutMoved/breakoutClosingWarning/breakoutReturned
│   ├── session-realtime.noop.ts         # EXTEND — no-op the 4 new methods
│   ├── media.gateway.ts                 # EXTEND — implement the 4 breakout push emitters (reuse identityRoom for membership-scoped delivery; membershipMap to staff room)
│   └── dto/session-events.dto.ts        # EXTEND — breakout delta payload shapes (shared with the gateway)
├── audit/
│   └── breakout-events.ts               # NEW — typed breakout audit-event constructors (mirror screen-share-events.ts)
├── audit/audit-recorder.service.ts      # EXTEND — widen KNOWN_ACTIONS with BREAKOUT_ACTIONS
├── common/error-codes.ts                # EXTEND — add breakout error codes (BREAKOUT_NOT_PERMITTED, BREAKOUT_CLOSED, …)
├── config/env.ts                        # EXTEND — BREAKOUT_CLOSING_WARNING_SEC (default 60), BREAKOUT_TIMER_SWEEP_ENABLED (default true)
└── app.module.ts                        # EXTEND — register BreakoutModule

apps/api/test/                           # NEW black-box specs (see quickstart.md for the matrix)
├── us1-breakout-create-assign.spec.ts        ├── us6-breakout-timer-auto-return.spec.ts
├── us2-breakout-move.spec.ts                  ├── us7-breakout-chat-scope.spec.ts
├── us3-breakout-return-all.spec.ts            ├── us8-breakout-policy-inheritance.spec.ts
├── us4-breakout-confidentiality.spec.ts       ├── breakout-authz.spec.ts            # default-deny across every control
├── us5-breakout-auto-assign.spec.ts           └── breakout-tenant-isolation.spec.ts

packages/database/prisma/
└── schema.prisma                        # EXTEND — additive: BreakoutSession, BreakoutRoom, BreakoutMembership, BreakoutEvent, 4 enums

packages/database/src/
├── tenant.ts                            # EXTEND — add the 4 breakout models to TENANT_OWNED_MODELS
└── index.ts                             # EXTEND — re-export the new models + enums

packages/shared/src/
├── audit.ts                             # EXTEND — add BREAKOUT_ACTIONS catalog + union member
└── index.ts                             # EXTEND — re-export BREAKOUT_ACTIONS / BreakoutAction

packages/api-client/src/schema.ts        # REGENERATE + commit (openapi-typescript)

apps/web/src/
├── pages/session/
│   ├── room.tsx                         # EXTEND — mount the breakout panel (host) + the in-breakout banner (participant)
│   ├── breakout-panel.tsx               # NEW — host: create/name rooms, assign/move (roster list / DnD), auto-assign, return-all, timer + countdown
│   ├── breakout-banner.tsx              # NEW — participant: which breakout, countdown + closing-warning, returning-to-main (aria-live)
│   └── breakout.test.tsx                # NEW — RTL + MSW + mocked livekit room switch
├── hooks/
│   ├── use-breakouts.ts                 # NEW — TanStack Query: open/close, create room, assign/move, auto-assign, timer, my-placement
│   ├── use-session-socket.ts            # EXTEND — handle the 4 breakout push events → cache invalidation
│   └── use-livekit-room.ts             # EXTEND — leave source room / join target room with the breakout credential (client-only)
├── lib/
│   └── livekit.ts                       # EXTEND — switchRoom(serverUrl, token) helper (mockable)
└── locales/{en,hi}.ts                   # EXTEND — session.breakout.* i18n keys (niche-aware via the template seam later)

apps/admin/src/
└── pages/sessions/…                     # EXTEND (read-only) — staff view: breakouts open + the membership map (from the host read)
```

**Structure Decision**: Web application in the existing pnpm monorepo. Because 007
**reuses** 004's media plane + gateway but owns a bounded new domain (rooms,
membership, a timer, a chat-scope seam) it is a **004 sibling module**
(`apps/api/src/breakout/`) that imports `MediaModule` — the **feature-006
`ChatModule` pattern**, not the feature-005 in-`media/` extension (005 genuinely
extends the room's credential; 007 adds a new resource tree + a sweeper, so a sibling
module keeps `media/` focused and the breakout control surface coherent). The frontend
mirrors the 004 session room: breakout **control** state over TanStack Query +
`@repo/api-client`, real-time via the existing session socket hook that invalidates
the cache, and the **media plane** (leave/join a sub-room with the target credential)
handled by the LiveKit client SDK directly (mocked in tests).

## Phase 0 — Outline & Research

See [research.md](./research.md). Resolves every clarify-focus item (C1 policy
inheritance; C2 visible host/assistant observation; C3 timer auto-return + warning/
grace; C4 confidentiality of content vs records) plus the feature-specific
standing-decision questions (the sub-room-per-breakout + per-room credential model
C5; breakout chat reuse C6; auto-assign scope C7; audit vs content + 009/013 seam C8;
the no-stranded/reconnect/parent-end semantics C9) and the integration patterns (the
sibling-module placement, the server-authoritative membership row, the idempotent
timer sweeper, the membership-scoped realtime delivery, the policy-inheritance
read-through).

**Output**: research.md with all decisions, rationale, and alternatives recorded
(R1–R13). No `NEEDS CLARIFICATION` remains.

## Phase 1 — Design & Contracts

- **data-model.md** — `BreakoutSession` (1:1 with `MediaSession`; status + the
  server-authoritative timer), `BreakoutRoom` (named, parent-namespaced SFU room),
  `BreakoutMembership` (the server-authoritative placement; `roomId null`=main; an
  `OBSERVER` row is visible in the roster), `BreakoutEvent` (append-only,
  timeline-feeding); enums `BreakoutSessionStatus`, `BreakoutRoomStatus`,
  `BreakoutMemberRole`, `BreakoutEventType`; fields, relations, indexes, tenant
  scoping; the session/placement/observer state machines; the additive
  `TENANT_OWNED_MODELS` entries; the V2 extensibility note (FR-027).
- **contracts/** — breakout-control endpoints (open/read/create-room/auto-assign/
  close; assign/move/my-placement/observe; set/extend/clear timer) with method/path/
  DTO shapes and typed error codes including 403 (default-deny: not permitted / not
  host) and 409 (invalid transition: already-open / not-open / closed-room /
  no-timer) semantics; the four new `/session` push events (push-only,
  membership-scoped via the identity rooms).
- **quickstart.md** — env setup, migration, contract regen, gate commands, and the
  test matrix (including the negative/critical paths — non-host denied,
  confidentiality isolation + silent-monitoring-attempt, visible-observation,
  no-stranded + reconcile, idempotent auto-return, move-into-closed-room, tenant +
  meeting isolation) to exercise the feature locally without a live SFU.
- **Agent context** — refresh the managed Spec Kit block in `CLAUDE.md` to point at
  this plan.

**Output**: data-model.md, contracts/*, quickstart.md, updated agent context.

## Phase 2 — Task planning approach

`/speckit-tasks` will derive a dependency-ordered `tasks.md`. Per the feature's tasks
note — **MVP = create + assign/move + return-all + audit; auto-assignment + timed
breakouts = V1; templates/conditional = V2 (not built)** — the ordering is:
shared/audit/error-code catalog extensions (`BREAKOUT_ACTIONS`, error codes, env) →
Prisma migration (`BreakoutSession`/`BreakoutRoom`/`BreakoutMembership`/`BreakoutEvent`
+ enums) + `TENANT_OWNED_MODELS` + client regen → export `MEDIA_SERVER_PORT` from
`MediaModule` + extend `SessionRealtimePort`/gateway/no-op with the breakout push
methods → **lifecycle**: open (create+name) + read state + create room + audit
(**MVP, critical-path**) → **membership**: assign/move (guarded row + target-room
credential mint via `MediaServerPort`) + audit + realtime (**MVP, critical-path, with
the confidentiality + reconcile negative tests**) → **return-all** shared service
(manual close) + the no-stranded guarantee + audit (**MVP, critical-path**) →
default-deny authorization across every control + `breakout.action_denied`
(**MVP, critical-path, negative tests**) → **visible observer-join** + audit
(**MVP confidentiality, critical-path**) → auto-assign (even + supplied grouping)
(**V1**) → the server-authoritative timer (set/extend/clear) + the **idempotent
auto-return sweeper** (**V1, critical-path, idempotency + missed-tick tests**) →
`BreakoutChatScopePort` + `RecordingInheritancePort` + `ConsentInheritancePort` with
safe non-weakening defaults (**V1 inheritance/chat seams**) → frontend: `use-breakouts`
control hooks, the host breakout panel, the participant in-breakout banner (aria-live
move/return announcements), the `use-session-socket` breakout events, the `lib/livekit`
room-switch helper → admin read surface → contract regen + gates. **Mark the
server-authoritative membership + per-room credentialing, the membership-scoped
confidentiality (incl. no-invisible-observation), the no-stranded return-all, the
idempotent timer auto-return, and the full audit coverage as critical-path with
negative tests.**

## Progress Tracking

- [x] Phase 0 — research.md generated (all clarify-focus items + integration patterns resolved)
- [x] Phase 1 — data-model.md, contracts/, quickstart.md generated
- [x] Phase 1 — agent context (CLAUDE.md SpecKit block) updated
- [x] Constitution Check — PASS pre-design and re-checked post-design (no exceptions)
- [ ] Phase 2 — tasks.md (created by /speckit-tasks, not this command)
