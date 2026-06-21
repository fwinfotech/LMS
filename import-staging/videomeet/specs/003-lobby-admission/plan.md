# Implementation Plan: Lobby, Waiting Room & Admission Control

**Branch**: `003-lobby-admission` | **Date**: 2026-06-11 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `specs/003-lobby-admission/spec.md`

## Summary

The lobby is the **default-deny gate** between a feature-002 join link and a live session: every
arrival at a meeting whose policy requires admission is held in a `WAITING` state and never reaches
media until an explicit decision (a host/granted-assistant action, or a matching auto-admit rule)
admits them; a host who has joined can **lock** the room to refuse all new arrivals with a typed
409-style outcome. Every admit/deny/auto-admit/re-admit/lock/unlock/pre-screen/override/denial is
emitted to the org's tamper-evident audit trail.

Technical approach (research.md): a new `LobbyModule` in `apps/api` following the feature-002 module
shape (thin controllers; request-scoped services holding business logic + audit; ports with safe
default adapters for the cross-feature seams; a `@nestjs/schedule` sweeper for server-authoritative
idle cleanup). A pure `AdmissionPolicyService.evaluate()` encodes the deterministic precedence
**lock > deny/hold > admit > default-hold** (C1), with a meeting whose admission policy is `OPEN`
short-circuiting to a direct-proceed outcome (no waiting room) while the entry is still recorded for
the timeline (FR-003). Real-time fan-out is a socket.io `/lobby` gateway
that is **push-only** — all mutations stay on the REST plane (reusing the existing guard chain,
`ValidationPipe`, `AppExceptionFilter`, and `AuditRecorder`), so the socket adds no new authorization
surface and the test suite never opens a socket (a `LobbyRealtimePort` with a recording in-memory test
adapter). Participant/host-by-link actions reuse the feature-002 `guest_session`/`meeting_host`
session tokens verified in-handler (`@Public()`), exactly as `JoinController` does. Data is one
additive Prisma migration (5 new models + enums; back-relations only on existing models), registered
in the tenant-scoping model set so Article VII isolation is automatic.

## Technical Context

**Language/Version**: TypeScript 5.9 (strict, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`,
`noImplicitOverride`, `useUnknownInCatchVariables`, `verbatimModuleSyntax`; **no `any`**). Node.js 24
LTS. apps/api is ESM (`"type": "module"`, module NodeNext).

**Primary Dependencies**: NestJS 11 (`@nestjs/common`/`core`/`platform-express`, `@nestjs/schedule`,
`@nestjs/swagger`); **NEW**: `@nestjs/websockets` + `@nestjs/platform-socket.io` (socket.io v4 — pure
JS, no native build, no `allowBuilds` change). Prisma 7.8 + `@prisma/adapter-pg`. `jose` (existing
`TokenService`). class-validator/class-transformer + Zod. nestjs-pino. Frontend: React 19 + Vite 7,
React Router v7, TanStack Query v5 over `@repo/api-client`, RHF + Zod, react-i18next; **NEW**:
`socket.io-client` for the lobby push hook. Vitest 4 + @testing-library/react + MSW.

**Storage**: PostgreSQL 17 (dev `postgresql://videomeet:videomeet@localhost:5434/videomeet`). New
models `LobbyRoom`, `LobbyArrival`, `LobbyArrivalFlag`, `AutoAdmitRule`, `PreScreeningGrant` +
back-relations (data-model.md). One partial unique index lives in `prisma/migrations-extra/`
(non-declarative). Audit reuses the existing append-only `AuditEvent`.

**Testing**: Vitest 4. API: unit (the pure admission engine across the full precedence truth table;
the role-projection mapper invariant; guarded-transition concurrency) + integration over HTTP through
the real guard chain (the 002/001 `test/helpers.ts` pattern), plus a focused gateway unit test
against the recording realtime adapter (no live socket). Frontend: component tests with MSW handlers
generated from OpenAPI + lobby socket fixtures (Article XX).

**Target Platform**: Linux server (API, AWS Mumbai for residency); modern browsers (web/admin SPAs).

**Project Type**: Web application — NestJS API + two React SPAs in a pnpm monorepo.

**Performance Goals**: A host sees a new arrival and a waiting person sees their status flip within a
few seconds of the deciding action (SC-002) — met by socket push + invalidate-and-refetch. Queue
reads are indexed `(lobbyRoomId, arrivedAt)` for FIFO render (FR-019).

**Constraints**: Server-authoritative admission truth (Article X) — clients never own whether they
are admitted. DPDP residency in-region (Article IV). Field-level privacy: assistants never see
host-only intake fields (Article VI/IX). No live SFU and no live push/email/intake store tonight
(standing decisions) — all behind ports with safe defaults.

**Scale/Scope**: MVP-to-V1 slice of one feature. ~5 new Prisma models, ~4 new permissions, one new
audit catalog (~14 actions), ~13 REST endpoints across 4 controllers + 1 socket gateway, host console
+ participant waiting view in `apps/web`, auto-admit policy editor in `apps/admin`.

## Constitution Check

*GATE: evaluated before Phase 0 and re-confirmed after Phase 1 design. Result: **PASS** — no
exceptions required (the pre-existing, already-recorded Article XIV sequencing exception from feature
001 is inherited unchanged; see the Article XIV row).*

| Article | Verdict | How this feature complies |
|---|---|---|
| **I — Security by default** | PASS | Waiting room is the default; admission is default-deny by construction; room lock is a first-class control; the precedence makes lock/deny dominate admit (R3/C1). No silent permissive path. |
| **II — Niche-aware UX** | PASS | "Reason for visit", host pre-admit panel, and labels are i18n-driven (en + hi); the waiting-room model is identical across verticals while labels/prompts adapt (spec Assumptions; R14). |
| **III — Low-friction joining** | PASS | Participants wait and are admitted with **display name only** via the existing `guest_session` token — no account, no extra setup (R6); reason-for-visit and intake never block (FR-026/FR-027). |
| **IV — Compliance posture first** | PASS | DPDP residency unchanged (single region); data minimization — guests store only display name + optional reason; intake content not stored (consumed read-only via port, R10); every state change audited. |
| **V — Workflow over bloat** | PASS | Directly serves "deliver a session safely" + "prove who entered"; deferred sub-features (knock-to-request, breakout admission, waiting-room chat) explicitly out (spec Assumptions). |
| **VI — Least privilege & SoD** | PASS | 4 distinct permissions (read/admit/lock/policy); ASSISTANT admit is grant-gated at the service layer; AUDITOR holds none and write attempts are denied **and recorded**; field-level privacy withholds host-only intake from assistants (R5/R11). Default-deny denials are audited. |
| **VII — Multi-tenant isolation** | PASS | All 5 new models added to `TENANT_OWNED_MODELS`, so member access goes through the request-scoped tenant client (org injected at the data layer); guest paths scope by the token's `org` claim (R6/R15). Tenant-isolation test in scope (SC-011). |
| **VIII — Privacy & consent first-class** | PASS (no consent owned here) | This feature stores no consent; it admits to the room and respects that a required step (consent) owned by 011/012 may interpose before media (spec Out-of-Scope). No new lawful-basis surface. |
| **IX — Data minimization & retention** | PASS | Minimal fields per arrival; intake not duplicated. Lobby rows are operational session state; a cleanup path exists (idle sweep marks abandoned arrivals `LEFT`, R12). No new long-lived PII class beyond the 001 guest identity already governed. |
| **X — Server-authoritative scheduling** | PASS | Idle/stale-waiting cleanup and the re-admission window bound run server-side via `@nestjs/schedule` + the guarded `FOR UPDATE SKIP LOCKED` idiom (R12, the 002 sweeper pattern); the socket never owns truth. |
| **XI — Contract-first API** | PASS | All endpoints documented as the OpenAPI 3.1 surface (contracts/); `@repo/api-client` regenerated and consumed by frontends; the socket channel is push-only and explicitly out of the HTTP contract (realtime.md). |
| **XII — Idempotency & safe retries** | PASS | Admit/deny/lock/unlock idempotent; all transitions are guarded `updateMany(where state)` (compare-and-set); invalid transitions return typed 409 (`ROOM_LOCKED`, `INVALID_LOBBY_STATE`, `NOT_WAITING`) never silent coercion (R7). |
| **XIII — Observability** | PASS | Correlation id flows from `x-correlation-id` into every audit event and pino log (existing middleware); structured logs; **no `console.log`** (lint-enforced). |
| **XIV — Tamper-evident audit log** | PASS (inherits 001's recorded sequencing exception) | Every trust-relevant action + every denial emits through the **existing single `AuditPort`** (R9); storage is the append-only `AuditEvent` until feature 009 hardens it with hash-chaining — the same, already-recorded exception in `specs/001-identity-orgs-access/plan.md`. No new exception introduced. |
| **XV — Tests mandatory** | PASS | Admission is a critical path → highest coverage incl. negatives (default-deny, locked refusal, ungranted assistant, invalid transitions, tamper/append-only). Acceptance scenarios map to tests (quickstart.md). |
| **XVI — Reproducible migrations & builds** | PASS | One additive Prisma migration; the partial unique index in `prisma/migrations-extra/` (the established mechanism for ORM-inexpressible constraints). |
| **XVII — Type safety & boundary validation** | PASS | Strict TS, no `any`; class-validator DTOs at every HTTP boundary; session tokens verified before use; socket handshake auth validates the token before any room join. |
| **XVIII — Quality gates** | PASS | `pnpm -r typecheck && lint && test && build` must be green; contract regen (`@repo/api-client generate`) after the API change. |
| **XIX — Generated clients only** | PASS | Web/admin consume `@repo/api-client` only; the socket client is a transport for push deltas, not a hand-written API request/response layer (it reuses the generated DTO types for payloads). |
| **XX — Frontend testing & contract-driven mocks** | PASS | Component tests with MSW handlers generated from OpenAPI + lobby socket fixtures; frontend can build against mocks before the endpoints land. |
| **Cross-cutting (a11y, i18n, default-deny)** | PASS | ARIA live-region announces new arrivals; all strings i18n (en + hi); ambiguity resolves to deny + audit (R3/R5). |

**Initial gate (pre-Phase 0): PASS.** **Post-design re-check (after Phase 1): PASS** — the design adds
no new constitutional risk; the only standing exception is the inherited 001 audit-storage sequencing,
unchanged. `## Complexity Tracking` is therefore empty.

## Project Structure

### Documentation (this feature)

```text
specs/003-lobby-admission/
├── plan.md              # This file
├── research.md          # Phase 0 — decisions R1..R15
├── data-model.md        # Phase 1 — Prisma additions
├── quickstart.md        # Phase 1 — local validation guide
├── contracts/           # Phase 1 — REST contracts + realtime channel
│   ├── README.md
│   ├── arrivals.md      # public participant/host-by-link surface
│   ├── admission.md     # member admit/deny/flag/override + queue read
│   ├── room.md          # member room state + lock/unlock
│   ├── policy.md        # member auto-admit rules + pre-screening grants
│   └── realtime.md      # socket.io /lobby push channel (non-OpenAPI)
└── tasks.md             # Phase 2 — created by /speckit.tasks (NOT here)
```

### Source Code (repository root)

```text
apps/api/src/
├── lobby/                          # NEW — feature 003 module (mirrors meetings/ shape)
│   ├── lobby.module.ts             # wires controllers, services, ports + default adapters, sweeper, gateway
│   ├── lobby.controller.ts         # @Public arrivals surface (begin waiting / me / leave) — session-token in-handler
│   ├── admission.controller.ts     # @OrgScoped queue read + admit/deny/flag/override
│   ├── room.controller.ts          # @OrgScoped room read + lock/unlock + host-present
│   ├── policy.controller.ts        # @OrgScoped auto-admit rules + pre-screening grants
│   ├── lobby.service.ts            # arrival lifecycle (begin waiting, leave), de-dup, re-admission (R7/R13)
│   ├── admission.service.ts        # admit/deny/override/flag — guarded transitions + audit + capacity
│   ├── room.service.ts             # lock/unlock/host-present + policy snapshot from Meeting
│   ├── policy.service.ts           # rule CRUD + grant CRUD; pre-screening authority checks
│   ├── admission-policy.service.ts # PURE evaluate() — OPEN-policy→proceed; else precedence lock>hold>admit>default (R3/C1/FR-003)
│   ├── lobby.gateway.ts            # socket.io /lobby gateway (handshake auth, rooms, push) (R1/R2)
│   ├── lobby-realtime.port.ts      # LobbyRealtimePort + gateway-backed default adapter (R2)
│   ├── intake-summary.port.ts      # IntakeSummaryPort + null default adapter (R10 — feature 010/011 seam)
│   ├── lobby-notification.port.ts  # LobbyNotificationPort + logging default adapter (R10 — feature 016 seam)
│   ├── invite-directory.port.ts    # InviteDirectoryPort + default (guests=UNKNOWN) (R4)
│   ├── room-capacity.port.ts       # RoomCapacityPort + null default adapter (R8 — feature 015/002 seam)
│   ├── lobby-idle.sweeper.ts       # @Cron idle/stale-waiting cleanup (R12, Article X)
│   ├── lobby.mappers.ts            # role-aware ArrivalViewDto projection (R11 — field-level privacy)
│   └── dto/
│       ├── arrivals.dto.ts
│       ├── admission.dto.ts
│       ├── room.dto.ts
│       └── policy.dto.ts
├── audit/
│   └── lobby-events.ts             # NEW — typed lobby audit-event constructors (mirrors meeting-events.ts, R9)
└── common/error-codes.ts          # EDIT — add ROOM_LOCKED, INVALID_LOBBY_STATE, LOBBY_CAPACITY_REACHED, NOT_WAITING, PRESCREEN_NOT_GRANTED, ADMISSION_POLICY_OPEN

packages/database/
├── prisma/schema.prisma            # EDIT — append feature-003 block + back-relations (additive)
├── prisma/migrations-extra/        # EDIT/ADD — partial unique index (lobby_arrival_one_live_per_identity)
└── src/{index.ts,tenant.ts}        # EDIT — export new models; add them to TENANT_OWNED_MODELS

packages/shared/src/
├── rbac.ts                         # EDIT — add lobby:read/admit/lock/policy:manage + role grants
└── audit.ts                        # EDIT — add LOBBY_ACTIONS catalog + LobbyAction type

packages/api-client/src/schema.ts   # REGENERATED (committed) after openapi:emit

apps/web/src/
├── pages/lobby/                    # NEW — host console (queue, admit/deny, lock) + participant waiting view
├── hooks/use-lobby.ts              # NEW — TanStack Query over @repo/api-client (read/act)
├── hooks/use-lobby-socket.ts       # NEW — socket.io-client push hook; invalidates query cache on delta
├── locales/{en,hi}.ts              # EDIT — lobby i18n keys
└── test/                           # NEW — component tests + MSW + socket fixtures

apps/admin/src/
├── pages/settings/                 # EDIT/NEW — auto-admit policy editor
├── hooks/use-lobby-policy.ts       # NEW
└── locales/{en,hi}.ts              # EDIT
```

**Structure Decision**: Web application in the existing pnpm monorepo. The new `apps/api/src/lobby/`
module copies the **feature-002 `meetings/` conventions verbatim** (thin controllers; request-scoped
services that own logic + audit and receive the tenant client from the guard chain; ports with safe
default adapters for every cross-feature seam; a `@nestjs/schedule` sweeper). The host console lives
in `apps/web` (hosts run live sessions there) and the org-wide auto-admit policy editor in
`apps/admin`, matching the established split. No new app or package is introduced.

## Deferred dependencies (build-order seams — ports with safe defaults)

Each is a port defined in `apps/api/src/lobby/` with a default adapter wired in `lobby.module.ts`; the
owning higher-numbered feature replaces the binding without reshaping this module.

| Seam | Port | Default adapter (tonight) | Owner | Spec ref |
|---|---|---|---|---|
| Media entry after admission | `mediaHandoff` payload on `ArrivalSelfDto` (a typed seam, no port) | returns `{ meetingId, occurrenceId, admittedAt }`; **no SFU token minted** | 004 | C7 |
| Intake summary (read-only) | `IntakeSummaryPort` | returns `null` ("no summary available") | 010/011 | C2, FR-027 |
| Out-of-app "someone waiting" delivery | `LobbyNotificationPort` | logs the intent only (no push/email) | 016 | C5, FR-021 |
| Per-invitee recognition for invite status | `InviteDirectoryPort` | guests → `UNKNOWN`; members by role | 002 (per-invitee) | C1/R4, FR-018a |
| Per-meeting capacity limit | `RoomCapacityPort` | returns `null` (no cap → admit proceeds) | 015/002 | C8, FR-034 |
| Real-time transport (internal but portable) | `LobbyRealtimePort` | socket.io gateway; tests use a recording in-memory adapter | — | R1/R2 |

**Audit storage** is the inherited 001 seam: events emit through the existing
`AuditPort`/`AuditRecorder` now and flow through feature 009's hash-chained store once it lands — no
code change here (R9).

## Capability this feature OWNS (no stub to replace)

Per the build-order rule, a feature must replace any stub it now owns and prove earlier features flow
through the real implementation. **003 owns no capability that 001/002 stubbed.** Feature 002's
`/join/host` already mints the `meeting_host` session token described as "consumed by features
003/004" and feature 002's `LoggingNotificationAdapter` is the *reminder* notification seam (feature
016), distinct from this feature's lobby-arrival notification port. There is therefore no 001/002
binding to re-point; 003 consumes the 002 join output as designed. (The audit `AuditPort` remains
owned by feature 009; 003 only extends its action catalog, exactly as 002 did.) A test asserts a
`meeting_host`/`guest_session` token from the 002 join flow is accepted by the lobby arrival
endpoint, proving the seam is live.

## Phasing within this feature (from the tasks note)

- **MVP slice** (US1, US2, US7): waiting room + per-arrival admit/deny + room lock/unlock + audit +
  the participant waiting view + tenant isolation. This is the safety guarantee and ships first.
- **V1 slice** (US3, US5, US6): auto-admit rules + invite-status surfacing + re-admission fast-path +
  FIFO queue ordering polish + the admin policy editor.
- **V1/V2 slice** (US4): assistant pre-screening grants + field-level privacy projection + host
  override.

All are **in scope for this feature** and built here. Explicitly **deferred** (spec Assumptions, not
built): knock-to-request on locked rooms, breakout-room admission, waiting-room chat.

## Complexity Tracking

> No Constitution Check violations — this section is intentionally empty.
