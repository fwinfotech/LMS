# Tasks: Lobby, Waiting Room & Admission Control

**Input**: Design documents from `specs/003-lobby-admission/`
**Prerequisites**: [plan.md](./plan.md), [spec.md](./spec.md), [research.md](./research.md) (R1–R15), [data-model.md](./data-model.md), [contracts/](./contracts/README.md), [quickstart.md](./quickstart.md)
**Branch**: `003-lobby-admission`

**Tests**: INCLUDED and mandatory — Constitution Article XV makes automated tests covering every
acceptance criterion non-optional, and admission is a **critical path** (the safety guarantee for
every regulated vertical) requiring the highest coverage incl. negatives (default-deny, locked
refusal, ungranted assistant, invalid transitions, tenant isolation, append-only audit) — plan
Constitution Check XV + Testing section. The template's "tests optional" rule is overridden. Within
each user-story phase the API test tasks come first and MUST fail before the implementation tasks make
them pass. The admission engine truth table and the role-projection mapper are **pure unit** tests (no
HTTP); everything else is integration over HTTP through the real guard chain (the 001/002
`test/helpers.ts` pattern); the socket gateway has a single focused unit test against the recording
in-memory realtime adapter — **no live socket in the suite** (R2).

**Organization**: Tasks are grouped by user story (US1–US7 from spec.md) so each story is an
independently implementable, independently testable increment. **Build order within the feature is
fixed by the plan's "Phasing within this feature" + the tasks note**: the MVP safety slice ships first
and is composed of US1 (waiting room + admit/deny) → US2 (room lock) → US7 (audit coverage), then the
V1 slice US3 (auto-admit) → US6 (invite-status surfacing) → US5 (re-admission fast-path), then the
V1/V2 slice US4 (assistant pre-screening + field-level privacy + host override). Phase numbering
therefore sequences **US1 → US2 → US7 → US3 → US6 → US5 → US4** (dependency order), not raw
story-number order. US7 (audit) is sequenced inside the MVP because the tasks note puts audit in the
MVP cut and it cross-cuts every later story — the typed event constructors + recorder allowlist land
in Foundational so the trail accumulates from US1 onward; US7's phase is the cross-cutting audit
*proof*.

## Format: `[ID] [P?] [Story?] Description with exact file path`

- **[P]**: parallelizable — different files, no dependency on an incomplete task
- **[Story]**: US1–US7 — present only on user-story phase tasks
- Ordering rule (binding, from the orchestrator + Articles XI/XIX): backend tasks → emit OpenAPI +
  regenerate `@repo/api-client` → frontend tasks. Each story phase that changes the contract repeats
  this sequence so stories stay independently deliverable. The socket `/lobby` channel is push-only
  and **not** part of the OpenAPI contract (realtime.md) — it never gates client regeneration.

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Install the feature's new (pure-JS) dependencies and document new environment
scaffolding. No behavior changes.

- [X] T001 Install the WebSocket gateway dependencies — run `pnpm --filter @repo/api add @nestjs/websockets @nestjs/platform-socket.io socket.io` (updates `apps/api/package.json`; socket.io v4 is pure-JS — no native build, no `pnpm-workspace.yaml allowBuilds` change per research R1 and plan Primary Dependencies)
- [X] T002 [P] Install the frontend socket client — run `pnpm --filter @repo/web add socket.io-client` (updates `apps/web/package.json`; used only by the lobby push hook `use-lobby-socket.ts`, R14 — `apps/admin` needs no socket client, its policy editor is REST-only)
- [X] T003 [P] Add the two new lobby env vars to `apps/api/.env.example` with safe defaults documented: `LOBBY_WAITING_IDLE_SEC=120` (a `WAITING` arrival whose `lastSeenAt` is older than this is swept to `LEFT` — R12) and `LOBBY_REALTIME_ENABLED=true` (when `false` the socket gateway is not mounted, REST poll only — quickstart "New environment variables"). No new secret — the socket handshake reuses `JWT_SECRET` via `TokenService`
- [X] T004 [P] Extend the Zod env loader in `apps/api/src/config/env.ts`: add `LOBBY_WAITING_IDLE_SEC` (`z.coerce.number().int().min(1).default(120)`) and `LOBBY_REALTIME_ENABLED` (a boolean parsed from `"true"`/`"false"`, default `true`) to `envSchema`, to the `ApiEnv` interface (`lobbyWaitingIdleSec: number`, `lobbyRealtimeEnabled: boolean`), and to the `loadApiEnv` mapping, failing fast on malformed values (Article XVII boundary validation; mirrors the existing meetings env block)

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Additive schema + migration + the partial unique index, shared RBAC/audit extensions,
error-code extensions, the typed lobby audit-event constructors + recorder allowlist widening, and the
six cross-feature/internal ports with their safe default adapters. Per the plan's "Phasing within this
feature" this blocks **every** user story — no lobby behavior can be built until the schema, the
extended guard inputs, the audit catalog, and the deferred-dependency seams exist.

**⚠️ CRITICAL**: No user-story work can begin until this phase is complete.

### Database layer (`packages/database`)

- [X] T005 Add the 6 new enums (`LobbyArrivalState`, `LobbyAdmissionKind`, `LobbyDecisionActorType`, `InviteStatus`, `AutoAdmitOutcome`) and 5 new models (`LobbyRoom`, `LobbyArrival`, `LobbyArrivalFlag`, `AutoAdmitRule`, `PreScreeningGrant`) to `packages/database/prisma/schema.prisma` exactly per [data-model.md](./data-model.md) — including every `@@index` (notably `LobbyArrival @@index([lobbyRoomId, arrivedAt])` for FIFO render and `@@index([state, lastSeenAt])` for the idle sweep), `@@unique` (`LobbyRoom.meetingId`, `PreScreeningGrant @@unique([meetingId, assistantAccountId])`), and `onDelete: Cascade` relations; additive only (no feature-001/002 model altered in this task)
- [X] T006 Add the back-relation fields only (no scalar columns) to the existing models in `packages/database/prisma/schema.prisma` per data-model.md "Edits to existing models": `Organization` → `lobbyRooms`, `lobbyArrivals`, `lobbyArrivalFlags`, `autoAdmitRules`, `preScreeningGrants`; `Meeting` → `lobbyRoom LobbyRoom?` (1:1); `GuestIdentity` → `lobbyArrivals LobbyArrival[]`; no FK/back-relation added to `MeetingOccurrence` (occurrenceId is a plain scope column) — no existing column altered or removed (Article XVI additive migration) (depends on T005)
- [X] T007 Create and apply the migration: `pnpm --filter @repo/database migrate:dev -- --name lobby_admission`, then regenerate the client (`pnpm --filter @repo/database db:generate` / `postinstall`) (depends on T006)
- [X] T008 Add the partial unique index to `packages/database/prisma/migrations-extra/` (a new `lobby_constraints.sql` applied by the same mechanism as `identity_constraints.sql` — see data-model.md "Partial unique index"): `CREATE UNIQUE INDEX lobby_arrival_one_live_per_identity ON "LobbyArrival" ("meetingId", "resolvedIdentityKey") WHERE "state" IN ('WAITING','ADMITTED');` — guarantees one LIVE queue entry per person per meeting (FR-004) while terminal `DENIED`/`LEFT` rows stay historical so a deny-then-return creates a fresh row (R7/R13); document the apply step alongside the existing `append_only.sql` mechanism (depends on T007)
- [X] T009 Register the 5 new models in `TENANT_OWNED_MODELS` in `packages/database/src/tenant.ts` (`LobbyRoom`, `LobbyArrival`, `LobbyArrivalFlag`, `AutoAdmitRule`, `PreScreeningGrant`) and re-export the new model types + enums from `packages/database/src/index.ts` (Article VII — every query via the request-scoped tenant client is forcibly org-scoped; data-model.md "Tenant scoping & exports") (depends on T007)
- [X] T010 [P] Extend the tenant-extension unit tests in `packages/database/src/tenant.test.ts`: assert `organizationId` is injected on reads/writes for each of the 5 new tenant-owned models and that addressing another org throws `TenantIsolationError` (mirrors the 001/002 coverage) (depends on T009)

### Shared packages (`packages/shared`)

- [X] T011 [P] Extend `packages/shared/src/rbac.ts`: add the 4 new permissions to the `PERMISSIONS` union (`lobby:read`, `lobby:admit`, `lobby:lock`, `lobby:policy:manage`), add their R5/FR-031 grants to `ROLE_PERMISSIONS` (OWNER/ADMIN → all four; **HOST → `lobby:read`, `lobby:admit`, `lobby:lock`, `lobby:policy:manage`** for own meetings — own-scope is a service/data-layer filter, not a guard concern; **ASSISTANT → `lobby:read`, `lobby:admit`** so the role-only guard admits it, with the live pre-screening grant enforced at the service layer, exactly like 002's delegated scheduling; PARTICIPANT → none; AUDITOR → none), and add the mutating ones (`lobby:admit`, `lobby:lock`, `lobby:policy:manage`) to `MUTATING_PERMISSIONS`. **Do NOT add any of the four to `PRIVILEGED_PERMISSIONS`** — locking is an instant in-session control with no MFA step-up, and the host may be on a `meeting_host` session token rather than a full member session (R5, contracts/README.md Permissions)
- [X] T012 [P] Extend `packages/shared/src/audit.ts`: add a `LOBBY_ACTIONS` const-array export with the 14 lobby actions from data-model.md "Audit event catalog" (`lobby.arrival_waiting`, `lobby.admitted`, `lobby.auto_admitted`, `lobby.denied`, `lobby.readmitted`, `lobby.left`, `lobby.room_locked`, `lobby.room_unlocked`, `lobby.policy_updated`, `lobby.prescreen_granted`, `lobby.prescreen_revoked`, `lobby.prescreen_action`, `lobby.host_override`, `lobby.action_denied`), add the derived `LobbyAction` type (`(typeof LOBBY_ACTIONS)[number]`), and **widen the shared `AuditEventInput.action` field type** to include `LobbyAction` (alongside the existing `IdentityAccessAction | MeetingAction`) so the typed lobby constructors (T017) type-check against the port (R9). NOTE: compile-time type only — the API recorder's runtime allowlist is widened separately in T017b
- [X] T013 Export the extended `rbac` + `audit` additions from `packages/shared/src/index.ts` if not already re-exported wholesale, and confirm `pnpm --filter @repo/shared typecheck` stays green (depends on T011, T012 — single shared barrel)
- [X] T014 [P] Extend `packages/shared/src/rbac.test.ts`: assert each new lobby permission's role grants against `ROLE_PERMISSIONS` per the R5 matrix (OWNER/ADMIN all four; HOST all four; **ASSISTANT exactly `lobby:read` + `lobby:admit`** and NOT `lobby:lock`/`lobby:policy:manage`; **PARTICIPANT and AUDITOR hold ZERO of the four** — the "zero lobby permissions" assertion applies to Participant/Auditor, not Assistant), assert the three mutating ones are in `MUTATING_PERMISSIONS`, and assert **none** of the four is in `PRIVILEGED_PERMISSIONS` (R5) (depends on T013)

### API foundation (`apps/api`)

- [X] T015 [P] Extend the error-code catalog in `apps/api/src/common/error-codes.ts` with the 6 new codes from contracts/README.md (`ROOM_LOCKED` 409, `INVALID_LOBBY_STATE` 409, `LOBBY_CAPACITY_REACHED` 409, `NOT_WAITING` 409, `PRESCREEN_NOT_GRANTED` 403, `ADMISSION_POLICY_OPEN` 409) with their bound HTTP statuses; the existing global exception filter envelope is reused unchanged
- [X] T016 [P] Confirm the feature-002 `meeting_host` and `guest_session`/`meeting_participant` token purposes in `apps/api/src/auth/token.service.ts` are sufficient for the lobby's public arrival path (the lobby consumes them, does not mint new join tokens — plan "Capability this feature OWNS"); add **no** new token purpose. Record in a one-line code comment that the lobby verifies these in-handler exactly as `join.controller.ts` does (R6). (No code change beyond the comment if the purposes already exist — this task is the explicit verification of the seam)
- [X] T017 [P] Create typed lobby audit-event constructors in new file `apps/api/src/audit/lobby-events.ts` mirroring `apps/api/src/audit/meeting-events.ts`: one constructor per `LOBBY_ACTIONS` entry, each structurally excluding tokens/secrets and any PII beyond claimed display name + reason from `oldValue`/`newValue` (e.g. `lobby.auto_admitted` carries `actorType: 'SYSTEM'` + `matchedRuleId`, never a token; `lobby.host_override` carries the superseded assistant decision in `oldValue` and the host outcome in `newValue`); all emit through the existing `AuditRecorder` port (R9, recorded Article XIV exception inherited from 001) (depends on T012)
- [X] T017b Extend the runtime known-actions allowlist in `apps/api/src/audit/audit-recorder.service.ts`: the recorder builds `KNOWN_ACTIONS` from the identity + meeting action arrays and throws `Unknown audit action` for anything absent. Add `...LOBBY_ACTIONS` (importing `LOBBY_ACTIONS` from `@repo/shared`) so lobby events pass the allowlist at runtime. WITHOUT this, every `lobby.*` emission throws at runtime and all backend lobby tests fail. The `scrub()` backstop is unchanged. (depends on T012; must land in Foundational before any user-story backend phase emits a lobby audit event)

### Cross-feature + internal ports + default adapters (Deferred dependencies — plan)

- [X] T018 [P] Create `apps/api/src/lobby/intake-summary.port.ts`: `IntakeSummaryPort` interface (`summaryFor({ organizationId, meetingId, arrivalIdentityKey }): Promise<IntakeSummary | null>`) + the default `NullIntakeSummaryAdapter` returning `null` ("no summary available") so the host pre-admit panel still renders name/reason/invite-status/timestamps (R10/C2 — feature 010/011 seam; FR-027/SC-012)
- [X] T019 [P] Create `apps/api/src/lobby/lobby-notification.port.ts`: `LobbyNotificationPort` interface (`someoneWaiting(intent): Promise<void>` carrying organizationId, meetingId, arrivalId, claimedDisplayName, arrivedAt, correlationId) + the default `LoggingLobbyNotificationAdapter` that logs the "someone waiting" intent and sends nothing (R10/C5 — feature 016 seam; in-app real-time is independent of this port, FR-021)
- [X] T020 [P] Create `apps/api/src/lobby/invite-directory.port.ts`: `InviteDirectoryPort` interface (`isRecognizedInvitee({ organizationId, meetingId, resolvedIdentityKey }): Promise<boolean>`) + the default adapter returning `false` for guests so they resolve to `UNKNOWN` (members are `INVITED` by role at the service layer) — `INDETERMINATE → UNKNOWN` always (R4/C1 — feature 002 per-invitee seam; FR-018a)
- [X] T021 [P] Create `apps/api/src/lobby/room-capacity.port.ts`: `RoomCapacityPort` interface (`capacityFor(meetingId): Promise<number | null>`) + the default `UnlimitedRoomCapacityAdapter` returning `null` (no cap → admit proceeds), mirroring 002's `UnlimitedPlanLimitsAdapter` (R8/C8 — feature 015/002 seam; FR-034)
- [X] T022 [P] Create `apps/api/src/lobby/lobby-realtime.port.ts`: `LobbyRealtimePort` interface abstracting "publish delta to room X" with the typed delta methods from realtime.md (`arrivalWaiting`, `arrivalDecided`, `arrivalLeft`, `roomChanged`, `flagAdded`, `arrivalSelfState`) — the default adapter is the socket.io gateway (T023b), and tests bind a **recording in-memory adapter** so the suite never opens a socket (R1/R2). Define the recording test adapter in `apps/api/test/helpers.ts` (or a sibling test util) so every integration test can assert deltas were published

**Checkpoint**: Schema migrated + partial unique index applied + tenant-scoped, shared matrix/audit
extended, error codes + lobby audit constructors + the runtime recorder allowlist widened (T017b) +
the six ports ready — user-story phases can begin.

---

## Phase 3: User Story 1 — Therapist holds clients in a waiting room and admits them one by one (Priority: P1) ðŸŽ¯ MVP

**Goal**: Every arrival at a `WAITING_ROOM` meeting is held in `WAITING` (default-deny) and never
connected to the session until an explicit host/assistant decision; the host sees a live FIFO queue
with claimed name + optional reason + invite status + wait time and an in-app arrival notification;
admit → `ADMITTED` (media handoff seam, removed from queue); deny → `DENIED` (clear "not admitted");
a denied arrival re-presenting the original link returns to `WAITING`, never auto-admitted;
de-duplication keeps one live row per identity.

**Independent Test** (spec): join as a participant via a valid link → `WAITING` (not connected);
sign in as host → arrival appears in the queue with name/reason/wait-time + arrival notification;
admit → `ADMITTED`; deny a second arrival → blocked.

**Why first** (plan + tasks note): a held waiting room with explicit per-person admit/deny is the
MVP core and the safety guarantee every other story composes on.

### Tests for User Story 1 (write FIRST — must fail before implementation)

- [X] T023 [P] [US1] Pure unit test for the admission engine `apps/api/test/admission-policy-engine.spec.ts` — exercise `AdmissionPolicyService.evaluate(arrival, room, rules)` across the precedence truth table with **no rules present** (the US1 default-deny slice): unlocked `WAITING_ROOM` + no rules → `HOLD`; `OPEN` policy + no rules → `PROCEED_OPEN` (direct proceed, FR-003); the function is side-effect-free (no DB) so this is a fast unit test. (The full lock/auto-admit precedence rows are added in US2/US3; this task asserts the default-deny + OPEN baselines — SC-001/FR-017/FR-003) (R3)
- [X] T024 [P] [US1] Integration test `apps/api/test/us1-waiting-admit-deny.spec.ts` — **US1-AS1**: `POST /lobby/arrivals` with a valid `guest_session` token at a `WAITING_ROOM` meeting → 201 `state: "WAITING"`, `positionInQueue: 1`, NOT connected (no `mediaHandoff`), `lobby.arrival_waiting` audited; **US1-AS2**: host `GET /orgs/:orgId/meetings/:meetingId/lobby/arrivals` → the arrival appears with `claimedDisplayName`, `reasonForVisit`, `inviteStatus`, `arrivedAt`/`waitingMs`, and the `LobbyNotificationPort.someoneWaiting` intent was emitted (assert via a recording test binding); **US1-AS3**: `POST …/arrivals/:id/admit` → 200 `state: "ADMITTED"`, `mediaHandoff` non-null, row removed from the default queue, `lobby.admitted` (before WAITING/after ADMITTED) audited; **US1-AS4**: `POST …/arrivals/:id/deny` → 200 `state: "DENIED"`, not connected, `lobby.denied` audited (FR-001, FR-006..FR-008, FR-020, FR-021)
- [X] T025 [P] [US1] Integration test `apps/api/test/us1-deny-reattempt-dedup.spec.ts` — **US1-AS5**: deny an arrival, then re-`POST /lobby/arrivals` with the same valid link → 201 `state: "WAITING"` (a fresh live row, never auto-admitted on the old link), SC-003; **US1-AS6**: three arrivals → host queue ordered by `arrivedAt` ASC (FIFO), longest-waiting first (SC-006); **de-dup**: the same identity opening the link twice concurrently yields exactly one live `WAITING` row (FR-004, the partial unique index from T008); a `GET /lobby/arrivals/me` reflects `WAITING`→`DENIED` without reload-equivalent re-query (FR-002) (FR-004, FR-009, FR-019)
- [X] T025a [P] [US1] Integration test `apps/api/test/us1-open-policy.spec.ts` (FR-003 / spec Edge Case "Arrival on a meeting that does not require admission") — at a meeting whose `admissionPolicy` is `OPEN`: `POST /lobby/arrivals` with a valid `guest_session` token → 201 `state: "ADMITTED"` directly (no `WAITING` hold), `mediaHandoff` non-null, and the entry is still recorded for the timeline (assert an admission/entry audit event); the host queue (`GET …/lobby/arrivals`) shows no held arrival for them; **and** a waiting-room-only member action attempted on the `OPEN` room (e.g. `POST …/lobby/room/lock`) → 409 `ADMISSION_POLICY_OPEN` (the engine short-circuit, FR-003) (FR-003, SC-001 — an OPEN-policy entry is recorded, never silently unaudited)
- [X] T025b [P] [US1] Integration test `apps/api/test/us1-deny-then-admit.spec.ts` (FR-010 / spec Edge Case "Host denies, then changes their mind") — host denies a `WAITING` arrival → `DENIED`, `lobby.denied` audited; the same person re-presents (`POST /lobby/arrivals`, same link) → a fresh `WAITING` row (FR-009, never auto-admitted); host admits the fresh row → `ADMITTED`, `lobby.admitted` audited, the later decision supersedes the earlier denial in the reconstructable timeline; assert a direct admit targeting the still-`DENIED` row returns 409 `NOT_WAITING` (reversal flows through re-presentation, not by mutating the terminal row — admission.md, data-model.md) (FR-010, FR-009, FR-028)

### Backend implementation for User Story 1

- [X] T026 [P] [US1] Create the arrivals DTOs in `apps/api/src/lobby/dto/arrivals.dto.ts`: `BeginArrivalDto` (`sessionToken` string, optional `reasonForVisit`), `LeaveArrivalDto` (`sessionToken`), and the `ArrivalSelfDto`/`MediaHandoffDto` response shapes from arrivals.md, with **explicit `@ApiProperty({ type })`** on every property (repo gotcha — tsx/esbuild emit no decorator metadata)
- [X] T027 [P] [US1] Create the admission DTOs in `apps/api/src/lobby/dto/admission.dto.ts`: `DenyArrivalDto` (optional `reason`), the `ArrivalViewDto` (host + assistant projections), `ArrivalFlagDto`, and the `?include=decided` query DTO from admission.md, with explicit `@ApiProperty`
- [X] T028 [US1] Create `apps/api/src/lobby/admission-policy.service.ts`: the **pure** `evaluate(arrival, room, rules)` returning `PROCEED_OPEN | HOLD | AUTO_ADMIT | REFUSE_LOCKED` with the precedence **room admissionPolicy=OPEN → PROCEED_OPEN (no waiting room, FR-003); else locked → REFUSE_LOCKED; else matching HOLD rule → HOLD; else matching ADMIT rule → AUTO_ADMIT; else HOLD (default-deny)** (R3/C1/FR-003) — for US1 the default-deny and the OPEN branches are exercised (no rules), but implement the full ordered function now so US2/US3 only add callers/tests; side-effect-free, no DB, no injection of the tenant client (makes T023 a unit test)
- [X] T029 [US1] Create `apps/api/src/lobby/lobby.mappers.ts`: the **single** viewer-role-aware projection `toArrivalView(arrival, viewerRole, intakeSummary)` — host/owner/admin view includes `intakeSummary`; assistant view **omits `intakeSummary`** and sets `intakeSummaryRedacted: true` (R11/FR-024) — and `toArrivalSelf(arrival, mediaHandoff, positionInQueue)`; this is the only place an arrival is projected to a DTO so no handler can leak host-only fields (the assistant-projection invariant is unit-tested in US4/T078)
- [X] T030 [US1] Create `LobbyModule` + the arrival-lifecycle service in `apps/api/src/lobby/lobby.module.ts` and `apps/api/src/lobby/lobby.service.ts`: `beginWaiting({ sessionToken, reasonForVisit })` (verify the `guest_session`/`meeting_host` token in-handler via `TokenService`, resolve identity + `resolvedIdentityKey`, lazily create the `LobbyRoom` from the meeting's admission policy, compute `inviteStatus` via `InviteDirectoryPort`, run `AdmissionPolicyService.evaluate` → for US1 `HOLD` creates/returns the de-duplicated `WAITING` `LobbyArrival` (emit `lobby.arrival_waiting` + `LobbyNotificationPort.someoneWaiting` + a realtime `arrivalWaiting` delta); `PROCEED_OPEN` (meeting policy `OPEN`, FR-003) creates/returns a directly-`ADMITTED` arrival with `mediaHandoff` and **no** waiting hold, recording the entry on the timeline — no `someoneWaiting` intent, no host decision required), `getOwnStatus(token)`, and `leave({ sessionToken })` (guarded `WAITING→LEFT`, `lobby.left`, realtime `arrivalLeft`); scope guest paths by the token's `org` claim via the raw `PrismaClient` (R6, never `TenantPrismaService`); register the six default port adapters (T018–T022) + `ScheduleModule` discovery here (depends on T026, T028, T029, T018–T022)
- [X] T031 [US1] Create `apps/api/src/lobby/admission.service.ts`: request-scoped, holds the host/assistant decision logic over the **tenant client** — `admit(arrivalId)` (guarded `updateMany(where state='WAITING')` → `ADMITTED`, set `decisionKind` MANUAL_HOST/MANUAL_ASSISTANT + decider, build `mediaHandoff`, emit `lobby.admitted` + realtime `arrivalDecided` + own `arrivalSelfState`; idempotent — admitting an already-`ADMITTED` arrival returns current state, no new audit) and `deny(arrivalId, reason?)` (guarded `WAITING→DENIED`, `lobby.denied`, realtime delta); invalid transition (admit/deny a `LEFT`/`DENIED`/already-decided arrival) → no row updated → throw `NOT_WAITING`/`INVALID_LOBBY_STATE` (409) with no change (FR-028, Article XII); HOST own-meeting scope enforced here as a query filter (R5) (depends on T030)
- [X] T032 [US1] Create the public arrivals controller `apps/api/src/lobby/lobby.controller.ts` (`@Public()`) per arrivals.md: `POST /lobby/arrivals` (begin/resume waiting; 201 WAITING or, later, ADMITTED; typed 409 `ROOM_LOCKED`/`LOBBY_CAPACITY_REACHED`/`MEETING_*`; 403 `INVALID_TOKEN`), `GET /lobby/arrivals/me` (Bearer session token; refreshes `lastSeenAt`), `POST /lobby/arrivals/leave` (204, idempotent) — all verify the session token in-handler, never `@OrgScoped` (R6) (depends on T030)
- [X] T033 [US1] Create the member admission controller `apps/api/src/lobby/admission.controller.ts` (`@OrgScoped()` under `/orgs/:orgId/meetings/:meetingId/lobby`) per admission.md: `GET …/arrivals` (`lobby:read`; FIFO `items: ArrivalViewDto[]` role-projected + `room: RoomStateDto`; `?include=decided`), `POST …/arrivals/:arrivalId/admit` (`lobby:admit`), `POST …/arrivals/:arrivalId/deny` (`lobby:admit`); `@RequirePermission(...)` per endpoint; foreign `:orgId`/arrival → 404 (tenant invisibility) (depends on T031, T029)
- [X] T034 [US1] Register `LobbyModule` in `apps/api/src/app.module.ts` (imports array, after `MeetingsModule`) so the controllers + sweeper + gateway are discovered (the gateway itself is added in US-realtime/T046; for US1 the realtime port resolves to a no-op-safe default if the gateway is not yet mounted — keep the default adapter tolerant of `LOBBY_REALTIME_ENABLED=false`) (depends on T030)

### API client regeneration (after US1 backend)

- [X] T035 [US1] Regenerate the typed client: `pnpm --filter @repo/api-client generate` (re-emits `apps/api/openapi.json`, regenerates `packages/api-client/src/schema.ts`); commit both; verify `pnpm -r typecheck` stays green (Articles XI/XIX) (depends on T032, T033)

### Frontend for User Story 1 (after T035)

- [X] T036 [US1] Web lobby data layer: `apps/web/src/hooks/use-lobby.ts` (TanStack Query over `@repo/api-client` only — read queue `GET …/lobby/arrivals`, admit, deny; participant `POST /lobby/arrivals` / `GET /lobby/arrivals/me` / leave) and extend `apps/web/src/test/msw.ts` with openapi-msw typed handlers for the lobby endpoints (single mock layer, Article XX)
- [X] T037 [P] [US1] Web host console page `apps/web/src/pages/lobby/host-console.tsx`: live FIFO waiting list with per-row claimed name + reason + invite status + wait time and per-person Admit/Deny actions; an **ARIA live region announces new arrivals** (cross-cutting a11y, FR-002/FR-019); typed empty/loading/error states (depends on T036)
- [X] T038 [P] [US1] Web participant waiting view page `apps/web/src/pages/lobby/waiting.tsx` (a `@Public` route reachable from the 002 join flow): shows "waiting for the host" with `positionInQueue`, flips to an "admitted"/"not admitted" state on poll; WCAG 2.2 AA labels/focus/announcements (depends on T036)
- [X] T039 [US1] Wire web lobby routes in `apps/web/src/app.tsx` and add all US1 i18n keys to `apps/web/src/locales/en.ts` + `apps/web/src/locales/hi.ts` (no hardcoded strings — cross-cutting; participant-facing labels default to the tele-therapy vocabulary, "Practitioner" for HOST, per Article II) (depends on T037, T038)
- [X] T040 [US1] Web lobby component tests `apps/web/src/pages/lobby/lobby.test.tsx`: host console renders the FIFO queue with name/reason/wait-time, admit removes a row, deny shows the denied state; participant view renders the waiting state with position and reflects an admit decision — all via typed MSW handlers (depends on T039)

**Checkpoint**: US1 fully functional — a held waiting room with per-person admit/deny end-to-end; the safety guarantee ships. This is the demoable MVP foundation.

---

## Phase 4: User Story 2 — Lawyer locks the room so no one else can enter (Priority: P1)

**Goal**: A host present in the meeting can lock the room; while locked a new arrival is refused with
the typed `ROOM_LOCKED` (409) — not queued, not connected — distinct from denied/ended; locking does
not retroactively deny already-waiting arrivals; lock overrides auto-admit; unlock restores normal
admission; lock before any host is present is `INVALID_LOBBY_STATE` and recorded; lock/unlock audited.

**Independent Test** (spec): join as host, lock, attempt a fresh participant link → refused with a
distinct "locked" outcome; lock recorded; unlock → a new arrival can again wait and be admitted.

**Why after US1** (plan): lock acts on the room + arrival lifecycle US1 establishes; the engine's
`REFUSE_LOCKED` branch is the lock's enforcement point.

### Tests for User Story 2 (write FIRST — must fail before implementation)

- [X] T041 [P] [US2] Extend `apps/api/test/admission-policy-engine.spec.ts` with the lock precedence rows: locked room → `REFUSE_LOCKED` regardless of any matching ADMIT rule (lock > admit), and locked beats default-hold — the pure-function assertions for SC-004/FR-015 (R3/C1) (depends on T023)
- [X] T042 [P] [US2] Integration test `apps/api/test/us2-room-lock.spec.ts` (CRITICAL PATH, SC-004) — **US2-AS1**: host `POST …/lobby/room/lock` → 200 `locked: true`, `lobby.room_locked` (before locked:false/after true) audited; **US2-AS2**: a new `POST /lobby/arrivals` to the locked room → 409 `ROOM_LOCKED` (typed, distinct), NOT queued, NOT connected; **US2-AS3**: host `GET …/lobby/room` shows `locked:true`; **US2-AS4**: `POST …/lobby/room/unlock` → 200 `locked:false`, subsequent arrival held again, `lobby.room_unlocked` audited; **US2-AS5**: an unlocked room holds normally; arrivals already `WAITING` at lock time remain individually admittable (FR-013) (FR-011..FR-015)
- [X] T043 [P] [US2] Integration test `apps/api/test/us2-lock-before-host.spec.ts` — **US2-AS6**: `POST …/lobby/room/lock` when `hostPresent:false` → 409 `INVALID_LOBBY_STATE`, no state change, and the disallowed attempt is **recorded** with a clear reason (`lobby.action_denied` or equivalent); `POST …/lobby/room/host-present` sets `hostPresent:true` and then lock succeeds (C6, FR-011)

### Backend implementation for User Story 2

- [X] T044 [P] [US2] Create the room DTOs in `apps/api/src/lobby/dto/room.dto.ts`: the `RoomStateDto` from room.md (`meetingId`, `admissionPolicy`, `locked`, `lockedAt`, `lockedByAccountId`, `hostPresent`, `waitingCount`, `admittedCount`, `capacity`) with explicit `@ApiProperty`
- [X] T045 [US2] Create `apps/api/src/lobby/room.service.ts`: `getRoom` (lazy default when no row exists — meeting's policy, `locked:false`, `hostPresent:false`; `capacity` via `RoomCapacityPort`), `lock` (guarded; reject when the room's `admissionPolicy` is `OPEN` with 409 `ADMISSION_POLICY_OPEN` — lock is a waiting-room-only control, FR-003; requires `hostPresentAt != null` else throw `INVALID_LOBBY_STATE` **and** emit `lobby.action_denied` per US2-AS6; idempotent; emit `lobby.room_locked` + realtime `roomChanged`), `unlock` (idempotent; `lobby.room_unlocked` + delta), `markHostPresent` (set `hostPresentAt`, host-only by role at the service layer, idempotent), and wire the engine's `REFUSE_LOCKED` branch into `lobby.service.beginWaiting` so a locked room returns `ROOM_LOCKED` (FR-012/FR-015) and lock overrides auto-admit; HOST own-scope enforced here (depends on T030, T028)
- [X] T046 [US2] Create the member room controller `apps/api/src/lobby/room.controller.ts` (`@OrgScoped()`) per room.md: `GET …/lobby/room` (`lobby:read`), `POST …/lobby/room/lock` (`lobby:lock`; 200 / 409 `INVALID_LOBBY_STATE`), `POST …/lobby/room/unlock` (`lobby:lock`), `POST …/lobby/room/host-present` (`lobby:read`, host-only at service layer); foreign → 404 (depends on T045)

### API client regeneration (after US2 backend)

- [X] T047 [US2] Regenerate `@repo/api-client` and commit `packages/api-client/src/schema.ts` + `apps/api/openapi.json`; verify `pnpm -r typecheck` green (depends on T046)

### Frontend for User Story 2 (after T047)

- [X] T048 [P] [US2] Web lock controls on `apps/web/src/pages/lobby/host-console.tsx` (extend): a lock/unlock toggle (disabled until `hostPresent`), a clear "room is locked — new arrivals refused" banner, and a host-present action wired to `POST …/lobby/room/host-present`; typed 409 `INVALID_LOBBY_STATE` handling; extend `apps/web/src/hooks/use-lobby.ts` + `apps/web/src/test/msw.ts` with room/lock/unlock/host-present handlers
- [X] T049 [P] [US2] Web participant "room is locked" state on `apps/web/src/pages/lobby/waiting.tsx` (extend): render the typed `ROOM_LOCKED` outcome distinctly from "not admitted"/"ended" (FR-012) (depends on T036)
- [X] T050 [US2] Add US2 i18n keys to `apps/web/src/locales/en.ts`/`hi.ts` (lock/unlock, locked banner, locked-arrival message) and extend `apps/web/src/pages/lobby/lobby.test.tsx`: lock toggle disabled before host-present then enabled, locked banner shown, participant locked-state rendered — via typed MSW handlers (depends on T048, T049)

**Checkpoint**: US1 + US2 — the full MVP safety slice (held waiting room + per-person admit/deny + room lock with a typed refusal) provable by the SC-004 critical-path suite.

---

## Phase 5: User Story 7 — Every admission decision is recorded for compliance (Priority: P2, MVP audit cut)

**Goal**: Every trust-relevant admission action (admit, deny, auto-admit, re-admit, lock, unlock,
pre-screen action, host override, denied/out-of-role action, waiting-room leave) emits an audit event
through the existing tamper-evident `AuditPort` carrying actor (or rule/SYSTEM for auto-admit), target
(arrival or room), action, before/after where applicable, timestamp, and a correlation id;
auto-admissions record the matching rule; events reconstruct the session access history in
chronological order and are not editable/deletable through any application path (append-only; storage
backbone is feature 009).

**Independent Test** (spec): perform each admission action and confirm each produces an audit event
with the required fields; confirm no application path can edit or delete those events.

**Why sequenced in the MVP cut** (tasks note): audit is in the MVP slice; the typed constructors +
recorder allowlist shipped in Foundational so the trail already accumulates from US1 — this phase is
the cross-cutting **proof** (completeness, attribution, append-only) and validates events as later
stories add actions.

### Tests for User Story 7 (write FIRST — must fail before implementation)

- [X] T051 [P] [US7] Integration test `apps/api/test/lobby-audit-completeness.spec.ts` (CRITICAL PATH, SC-010) — exercise every admission path available so far (arrival_waiting, admitted, denied, room_locked, room_unlocked, left; auto_admitted/readmitted/prescreen_action/host_override/action_denied are asserted as their owning stories land — structure the suite around `LOBBY_ACTIONS` so gaps surface) and assert each emits with **actor-or-rule, target, action, timestamp, before/after where applicable, and a correlation id**; assert no audit payload contains a token/secret or PII beyond claimed name + reason; **US7-AS4**: an `auto_admitted` event records the matching `matchedRuleId` and `actorType: SYSTEM` (FR-029, R9)
- [X] T052 [P] [US7] Integration test `apps/api/test/lobby-append-only.spec.ts` (SC-010, FR-030) — **US7-AS2/AS3**: after a sequence of admission events, an authorized auditor/admin read reconstructs the meeting's access history in chronological order; assert there is **no application path** to update or delete a `lobby.*` `AuditEvent` (the append-only guarantee; storage hardening is feature 009) — reuse the 001/002 append-only assertion idiom
- [X] T053 [P] [US7] Integration test `apps/api/test/lobby-audit-recorder-seam.spec.ts` — assert `lobby.*` events flow through the **existing** `AuditRecorder`/`AuditPort` into the 009-shaped `AuditEvent` table (the recorded Article XIV exception), proving feature 009 will only harden storage, not re-route emission (plan "Audit storage" row; mirrors `meeting-audit-recorder-seam.spec.ts`)

### Backend implementation for User Story 7

- [X] T054 [US7] Verify/complete audit emission across all lobby services so far (`lobby.service`, `admission.service`, `room.service`): confirm every guarded transition and every default-deny denial (`PERMISSION_DENIED`, `PRESCREEN_NOT_GRANTED`, lock-before-host) emits the correct typed constructor from `apps/api/src/audit/lobby-events.ts` with before/after + correlation id; add any missing `lobby.action_denied` emission for out-of-role/ungranted write attempts (FR-031/SC-010-AS5). No new endpoint — this hardens emission to pass T051–T053 (depends on T031, T045, T017)

### Audit reconstruction surface (read — reuses feature 009's read path)

- [X] T055 [US7] Confirm lobby actions render in the existing admin audit explorer: verify `apps/admin/src/pages/audit/index.tsx` already lists the catalog and that the new `lobby.*` action strings display (the explorer is catalog-driven from 001/002); add any lobby-specific label to `apps/admin/src/locales/en.ts`/`hi.ts`. No new read endpoint — reconstruction uses the existing audit read surface (the immutable history read is feature 009's surface) (depends on T012) — VERIFIED: the explorer's action filter is a free-text input and `audit-event-list.tsx` renders `event.action` verbatim, so `lobby.*` strings display with no per-action label needed (consistent with how `meeting.*`/`identity.*` render)

**Checkpoint**: US7 — admission audit completeness, attribution (incl. SYSTEM/rule), and append-only provable; the MVP cut (US1 + US2 + US7) is complete and is the safety + evidentiary guarantee.

---

## Phase 6: User Story 3 — Staff are auto-admitted while clients are held (Priority: P2, V1)

**Goal**: Configurable auto-admit rules (by role and/or invite status) admit matching arrivals with no
host action while everything unmatched is held (default-deny); conflicts resolve by the fixed
precedence **lock > HOLD > ADMIT > default-hold** deterministically; a locked room refuses even an
ADMIT-matching arrival; auto-admitted vs manually-admitted entries are distinguishable (the rule is
recorded); capacity is enforced at admission via the seam.

**Independent Test** (spec): configure an auto-admit rule for a role → a matching staff member is
admitted automatically (no host action) and recorded as auto with the rule identified; a non-matching
client is still held.

### Tests for User Story 3 (write FIRST — must fail before implementation)

- [X] T056 [P] [US3] Extend `apps/api/test/admission-policy-engine.spec.ts` to the **full** precedence truth table (SC-005): role-match ADMIT → `AUTO_ADMIT`; invite-status ADMIT (INVITED) → `AUTO_ADMIT` while UNKNOWN holds; a HOLD rule + an ADMIT rule both matching → `HOLD` (deny/hold wins); locked + ADMIT-match → `REFUSE_LOCKED`; no rule matches → `HOLD` (default-deny) — every cell deterministic (FR-018/FR-017/FR-015, C1) (depends on T041)
- [X] T057 [P] [US3] Integration test `apps/api/test/us3-auto-admit.spec.ts` — **US3-AS1**: with an ADMIT rule for a role, a matching arrival's `POST /lobby/arrivals` → 201 `state: "ADMITTED"` with no host action, `lobby.auto_admitted` (SYSTEM, `matchedRuleId`) audited; **US3-AS2**: an INVITED-keyed ADMIT rule auto-admits a recognized invitee while an UNKNOWN link-holder is held; **US3-AS3**: no matching rule → held (default-deny); **US3-AS5**: locked room → an ADMIT-matching arrival refused `ROOM_LOCKED`; **US3-AS6**: host queue/timeline distinguishes auto vs manual admissions (decision kind) (FR-016..FR-018)
- [X] T058 [P] [US3] Integration test `apps/api/test/us3-policy-crud-tenant.spec.ts` — auto-admit rule CRUD over `POST/GET/PATCH/DELETE …/auto-admit-rules` (org-wide and meeting-scoped): create with at least one match condition (both null → 400 `VALIDATION_FAILED`), `lobby.policy_updated` audited on each mutation; permission gate `lobby:policy:manage` (lacking → 403); **tenant isolation**: org B cannot read/mutate org A's rules (404) (FR-016, FR-031, FR-032)
- [X] T059 [P] [US3] Integration test `apps/api/test/lobby-capacity-seam.spec.ts` (SC-013) — bind a `RoomCapacityPort` returning `1`; admit a 2nd arrival (manual or auto) → 409 `LOBBY_CAPACITY_REACHED` (checked inside the admit transaction); with the default `null` adapter admission proceeds (FR-034, C8, R8)

### Backend implementation for User Story 3

- [X] T060 [P] [US3] Create the policy DTOs in `apps/api/src/lobby/dto/policy.dto.ts`: `CreateAutoAdmitRuleDto`/`UpdateAutoAdmitRuleDto` (optional `matchRole`, optional `matchInviteStatus`, `outcome`, `enabled`; class-validator rule requiring at least one match condition), `AutoAdmitRuleDto`, and the pre-screening grant DTOs (used in US4) with explicit `@ApiProperty`
- [X] T061 [US3] Create `apps/api/src/lobby/policy.service.ts`: auto-admit rule CRUD over the tenant client (create/list/update/delete, org-wide and meeting-scoped resolution where meeting rules override org defaults — the fixed precedence is in the engine, not stored), each mutation emitting `lobby.policy_updated`; reject both-null match conditions; HOST own-meeting scope for meeting-level rules (R5) (depends on T030, T028)
- [X] T062 [US3] Wire the engine's `AUTO_ADMIT` branch + capacity into `lobby.service.beginWaiting` and `admission.service.admit`: on `evaluate → AUTO_ADMIT`, count current `ADMITTED` via `RoomCapacityPort` **inside the admit transaction** (exceeds → `LOBBY_CAPACITY_REACHED`), else transition to `ADMITTED` with `decisionKind: AUTO_RULE`, `actorType: SYSTEM`, `matchedRuleId`, emit `lobby.auto_admitted` + realtime `arrivalDecided` + own `arrivalSelfState`; record decision kind so auto vs manual is distinguishable (FR-016/FR-034/US3-AS6) (depends on T061, T031, T045, T021)
- [X] T063 [US3] Create the policy controller `apps/api/src/lobby/policy.controller.ts` (`@OrgScoped()`) per policy.md: `POST/GET/PATCH/DELETE /orgs/:orgId[/meetings/:meetingId]/lobby/auto-admit-rules` (`lobby:policy:manage` for mutations, `lobby:read` for GET); both org-wide and meeting-scoped route variants; foreign → 404 (depends on T061)

### API client regeneration (after US3 backend)

- [X] T064 [US3] Regenerate `@repo/api-client` and commit `packages/api-client/src/schema.ts` + `apps/api/openapi.json` (depends on T063)

### Frontend for User Story 3 (after T064) — `apps/admin` (org-wide configuration, R14)

- [X] T065 [US3] Admin auto-admit policy data layer + editor: `apps/admin/src/hooks/use-lobby-policy.ts` (TanStack Query over `@repo/api-client` only — rule list/create/update/delete) and `apps/admin/src/pages/settings/auto-admit.tsx` (an auto-admit rule editor under settings: role/invite-status match pickers, ADMIT/HOLD outcome, enable toggle, with the documented precedence note "lock > HOLD > ADMIT > default-hold"); extend `apps/admin/src/test/msw.ts` with typed rule handlers
- [X] T066 [US3] Wire the admin settings route in `apps/admin/src/app.tsx`, add US3 i18n keys to `apps/admin/src/locales/en.ts`/`hi.ts`, and add component tests `apps/admin/src/pages/settings/auto-admit.test.tsx`: create a role rule, both-null validation error surfaced, precedence note shown, delete removes a rule — via typed MSW handlers (depends on T065)
- [X] T067 [P] [US3] Web host console (extend `apps/web/src/pages/lobby/host-console.tsx`): label auto-admitted vs manually-admitted arrivals in the decided/timeline view (US3-AS6) using the `decision.kind` field; no new endpoint (depends on T036)

**Checkpoint**: US3 — auto-admit by role/invite-status with deterministic precedence, distinguishable auto entries, and the capacity seam provable.

---

## Phase 7: User Story 6 — Invite status informs the host's decision (Priority: P3, V1)

**Goal**: Each waiting arrival's invite status (recognized invitee vs unknown link-holder) is computed
and surfaced to the host queue and to auto-admit rules; indeterminate status resolves to `UNKNOWN`
(default-deny posture), never assumed invited.

**Independent Test** (spec): a known invitee and an unknown link-holder both arrive → the host queue
clearly labels each, and an invite-status-keyed auto-admit rule treats them differently.

**Why after US3** (plan): invite status feeds the auto-admit rule inputs US3 introduced; surfacing it
on the queue is a refinement on the US1 display.

### Tests for User Story 6 (write FIRST — must fail before implementation)

- [X] T068 [P] [US6] Integration test `apps/api/test/us6-invite-status.spec.ts` — **US6-AS1**: a member arrival recognized for the meeting → `inviteStatus: INVITED` in the host queue; **US6-AS2**: a valid guest link-holder not recognized → `inviteStatus: UNKNOWN`; **US6-AS3**: an INVITED-keyed auto-admit rule admits the invitee while the UNKNOWN holds (consistent with US3); **US6-AS4**: when invite status cannot be determined → treated as `UNKNOWN`, never assumed invited (FR-018a); assert the default `InviteDirectoryPort` resolves guests → `UNKNOWN` and members → `INVITED` by role (R4)

### Backend implementation for User Story 6

- [X] T069 [US6] Finalize `inviteStatus` resolution in `apps/api/src/lobby/lobby.service.ts` (beginWaiting): members authenticated by an `access`-class principal in the meeting's org → `INVITED` by role; guests → consult `InviteDirectoryPort.isRecognizedInvitee` (default `false` → `UNKNOWN`); `INDETERMINATE → UNKNOWN` always; persist `inviteStatus` on the `LobbyArrival` so the queue and the engine read a stable value (FR-018a, R4) (depends on T030, T020)

### API client regeneration (after US6 backend, only if the contract changed)

- [X] T070 [US6] `inviteStatus` is already on `ArrivalViewDto`/`ArrivalSelfDto` (US1 DTOs); if T069 changed no request/response shape, record "no contract change" — otherwise regenerate `@repo/api-client` and commit `packages/api-client/src/schema.ts` + `apps/api/openapi.json` (depends on T069)

### Frontend for User Story 6 (after T070)

- [X] T071 [P] [US6] Web host console (extend `apps/web/src/pages/lobby/host-console.tsx`): a clear per-row invite-status badge ("Invited" vs "Unknown link-holder") so the host can scrutinize unknown arrivals (US6-AS1/AS2); add the badge i18n keys to `apps/web/src/locales/en.ts`/`hi.ts` and extend `apps/web/src/pages/lobby/lobby.test.tsx` to assert the badge renders for each status — via typed MSW handlers (depends on T036)

**Checkpoint**: US6 — invite-status surfacing on the queue and as a rule input, with indeterminate→unknown, provable.

---

## Phase 8: User Story 5 — A dropped participant is re-admitted without re-queueing (Priority: P2, V1)

**Goal**: A previously-admitted participant who dropped and rejoins within the meeting's join window is
re-admitted directly (no re-queue, no new host decision) with `readmission: true` — UNLESS the room
has since been locked (then refused `ROOM_LOCKED` or held per the locked-room rule) or the join window
has closed (then `MEETING_ENDED`); a previously-denied returner gets no fast-path and is held as a new
arrival; re-admission is distinguished from first admission in the record.

**Independent Test** (spec): admit a participant, simulate a drop, rejoin in-window unlocked →
re-enter directly without re-queue; repeat after locking → re-queued/refused rather than silently
re-admitted.

**Why after US3** (plan): the fast-path is bounded by the lock state (US2) and the join window (002),
and it reuses the auto-admit `ADMITTED` transition path from US3; the idle sweeper also enforces the
window bound.

### Tests for User Story 5 (write FIRST — must fail before implementation)

- [X] T072 [P] [US5] Integration test `apps/api/test/us5-readmission.spec.ts` (CRITICAL PATH, SC-009) — **US5-AS1**: admit an arrival, set `droppedAt`, rejoin in-window unlocked via `POST /lobby/arrivals` → 201 `state: "ADMITTED"`, `readmission: true`, skips the queue, no new host decision, `lobby.readmitted` audited; **US5-AS2**: repeat after the room is locked → 409 `ROOM_LOCKED` (not silently re-admitted); **US5-AS3**: rejoin after the join window closed → 409 `MEETING_ENDED` (window owned by 002); **US5-AS4**: a previously-`DENIED` returner → fresh `WAITING`, no fast-path; **US5-AS5**: the record distinguishes re-admission (`readmission:true`) from a first admission (FR-022, FR-023, C3)
- [X] T073 [P] [US5] Integration test `apps/api/test/lobby-idle-sweep.spec.ts` — a `WAITING` arrival whose `lastSeenAt` is older than `LOBBY_WAITING_IDLE_SEC` is swept to `LEFT` by the `LobbyIdleSweeper` (guarded `updateMany(where state='WAITING')`, exactly-once under a double tick), `lobby.left` audited, queue delta published (FR-005, R12); `GET /lobby/arrivals/me` refreshes `lastSeenAt` so a live participant is not swept

### Backend implementation for User Story 5

- [X] T074 [US5] Implement the re-admission fast-path in `apps/api/src/lobby/lobby.service.ts` (beginWaiting): key off `resolvedIdentityKey`; if the most recent terminal row for the meeting is `ADMITTED`-then-dropped (has `droppedAt`, no later `DENIED`) AND the room is unlocked AND inside the join window → transition directly to `ADMITTED` with `readmission: true` + `decisionKind: READMISSION`, emit `lobby.readmitted`; locked → `ROOM_LOCKED`; window closed → `MEETING_ENDED`; a previously-`DENIED` returner gets a fresh `WAITING` row (R13, C3); a `droppedAt`-setting path is exercised by the test seam (admitted→dropped is a media-plane signal owned by 004; here the test sets `droppedAt` directly) (depends on T030, T045)
- [X] T075 [US5] Create the idle/stale-waiting sweeper `apps/api/src/lobby/lobby-idle.sweeper.ts`: `@nestjs/schedule` cron (every minute, the 002 sweeper idiom), claim `WAITING` rows with `lastSeenAt < now - LOBBY_WAITING_IDLE_SEC` via `SELECT … FOR UPDATE SKIP LOCKED`, guarded `WAITING→LEFT`, emit `lobby.left` + a realtime `arrivalLeft` delta, and log a per-run structured heartbeat so a missed tick is detectable (R12, Article X health-monitored); the fast-path's join-window bound (FR-022/FR-023) is enforced in T074, not here; register in `LobbyModule` (depends on T030)

### API client regeneration (after US5 backend, only if the contract changed)

- [X] T076 [US5] `readmission` is already on `ArrivalSelfDto` (US1 DTOs); if T074/T075 changed no request/response shape, record "no contract change" — otherwise regenerate `@repo/api-client` and commit `packages/api-client/src/schema.ts` + `apps/api/openapi.json` (depends on T074, T075)

### Frontend for User Story 5 (after T076)

- [X] T077 [P] [US5] Web participant waiting view (extend `apps/web/src/pages/lobby/waiting.tsx`): on a reconnect that fast-paths to `ADMITTED` with `readmission:true`, render a brief "reconnected" affordance rather than a fresh queue position; add i18n keys to `apps/web/src/locales/en.ts`/`hi.ts` and extend `apps/web/src/pages/lobby/lobby.test.tsx` to assert the re-admitted state renders distinctly — via typed MSW handlers (depends on T036)

**Checkpoint**: US5 — re-admission fast-path (no re-queue when unlocked/in-window; refused when locked; ended after window) and idle-sweep cleanup provable.

---

## Phase 9: User Story 4 — Assistant pre-screens the queue before the host admits (Priority: P2, V1/V2)

**Goal**: A granted assistant can view and act on the queue (admit/deny/flag) on the host's behalf,
attributed to the assistant; an ungranted assistant is denied every queue action (`PRESCREEN_NOT_GRANTED`,
recorded); the assistant view withholds host-only intake fields (field-level access control); the host
can always override an assistant's pending/prior decision (host wins, recorded as an override); a
revoked grant ends authority immediately and voids un-acted decisions; concurrent host/assistant
actions resolve deterministically with no contradictory state.

**Independent Test** (spec): grant an assistant pre-screening, have them admit one and deny another
(both attributed to the assistant), confirm their view omits host-only intake fields, and confirm a
host override of an assistant decision wins and is recorded.

**Why last** (plan): pre-screening layers an authorization grant + a field-level privacy boundary +
host-override concurrency on top of the established admit/deny core; it is the V1/V2 slice.

### Tests for User Story 4 (write FIRST — must fail before implementation)

- [X] T078 [P] [US4] Pure unit test `apps/api/test/arrival-view-projection.spec.ts` (SC-007) — assert `toArrivalView(arrival, 'ASSISTANT', summary)` **never** contains `intakeSummary` and sets `intakeSummaryRedacted: true`, while `toArrivalView(arrival, 'HOST', summary)` includes `intakeSummary`; the single-projection invariant (R11/FR-024) — a fast unit test on the mapper, no HTTP
- [X] T079 [P] [US4] Integration test `apps/api/test/us4-prescreening.spec.ts` — **US4-AS1**: a granted assistant `GET …/arrivals` + admit/deny → actions succeed and are recorded `lobby.prescreen_action` attributing the assistant; **US4-AS2**: an assistant **without** a grant attempting any queue action → 403 `PRESCREEN_NOT_GRANTED`, recorded `lobby.action_denied` (default-deny); **US4-AS3**: the assistant's `ArrivalViewDto` omits `intakeSummary` (field-level access control, asserted over HTTP too); **US4-AS5**: an assistant flag is surfaced in the host's `ArrivalViewDto.flags` (FR-019b, FR-024, US4-AS1/AS2/AS3/AS5)
- [X] T080 [P] [US4] Integration test `apps/api/test/us4-host-override-concurrency.spec.ts` (CRITICAL PATH, SC-008) — **US4-AS4**: an assistant denies an arrival, then the host `POST …/arrivals/:id/override { outcome: "ADMIT" }` → the host's outcome supersedes (host wins), `lobby.host_override` records the superseded assistant decision in `oldValue` and the host outcome in `newValue`; **US4-AS6**: concurrent host + assistant actions on the same arrival never produce a contradictory `ADMITTED`-and-`DENIED` state (guarded transitions; host override precedence; otherwise last-write-wins), both audited; an assistant calling `…/override` → 403 `PERMISSION_DENIED` (override is host-only) (FR-025, SC-008)
- [X] T081 [P] [US4] Integration test `apps/api/test/us4-grant-revocation.spec.ts` — grant CRUD over `POST/GET/DELETE …/prescreening-grants` (`lobby:policy:manage`; duplicate live grant → 409 `INVALID_LOBBY_STATE`; `assistantAccountId` not an ACTIVE member → 400; `lobby.prescreen_granted`/`lobby.prescreen_revoked` audited); **FR-025a / US4 edge**: after revoke, the assistant's subsequent queue action → `PRESCREEN_NOT_GRANTED` and any un-acted/pending decision does not take effect; **tenant isolation**: org B cannot read/mutate org A's grants (404) (FR-019b, FR-025a, FR-032)

### Backend implementation for User Story 4

- [X] T082 [US4] Implement pre-screening grant CRUD in `apps/api/src/lobby/policy.service.ts` (extend): `grant({ assistantAccountId })` (validate the assistant is an ACTIVE org member else 400; one live grant per (meeting, assistant) else 409 `INVALID_LOBBY_STATE`; emit `lobby.prescreen_granted`), `listGrants`, `revoke(grantId)` (set `revokedAt`, emit `lobby.prescreen_revoked`); a `assertPrescreeningGranted(meetingId, assistantAccountId)` helper that the admission service calls (FR-019b, FR-025a) (depends on T061)
- [X] T083 [US4] Enforce the assistant grant + add flag/override in `apps/api/src/lobby/admission.service.ts` (extend): when the actor is an ASSISTANT, require a live grant via `assertPrescreeningGranted` before admit/deny/flag (absence → 403 `PRESCREEN_NOT_GRANTED`, audited `lobby.action_denied`); attribute assistant decisions `decisionKind: MANUAL_ASSISTANT` + `lobby.prescreen_action`; add `flag(arrivalId, note)` (creates a `LobbyArrivalFlag`, `lobby.prescreen_action` subtype flag, realtime `flagAdded`) and `override(arrivalId, { outcome, reason? })` (host/owner/admin only — assistant → 403 `PERMISSION_DENIED`; supersedes any assistant decision deterministically; `lobby.host_override` with old/new) (depends on T031, T082)
- [X] T084 [US4] Add the flag + override endpoints to `apps/api/src/lobby/admission.controller.ts` (extend) per admission.md: `POST …/arrivals/:arrivalId/flag` (`lobby:read` + grant for an assistant) and `POST …/arrivals/:arrivalId/override` (`lobby:admit` + host/owner/admin), and the grant endpoints to `apps/api/src/lobby/policy.controller.ts` (extend) per policy.md: `POST/GET/DELETE /orgs/:orgId/meetings/:meetingId/lobby/prescreening-grants` (`lobby:policy:manage`, `lobby:read` for GET) (depends on T083, T082)

### API client regeneration (after US4 backend)

- [X] T085 [US4] Regenerate `@repo/api-client` and commit `packages/api-client/src/schema.ts` + `apps/api/openapi.json` (depends on T084)

### Frontend for User Story 4 (after T085)

- [X] T086 [US4] Web host console (extend `apps/web/src/pages/lobby/host-console.tsx`): render assistant flags on each arrival row, and an override affordance for the host on an assistant-decided arrival; extend `apps/web/src/hooks/use-lobby.ts` + `apps/web/src/test/msw.ts` with flag/override handlers
- [X] T087 [P] [US4] Web assistant pre-screening view (extend `apps/web/src/pages/lobby/host-console.tsx` with a role-aware projection, or a sibling `apps/web/src/pages/lobby/prescreen.tsx`): the assistant sees the reduced subset (no intake summary), can admit/deny/flag, and sees an ungranted "not permitted" state when the grant is absent (default-deny on the wire too) (depends on T036) — IMPLEMENTED as a role-aware projection in `host-console.tsx`: `isAssistant` hides the intake summary (the server projection sets `intakeSummaryRedacted`), shows the flag affordance, and the queue 403 `PRESCREEN_NOT_GRANTED` renders via `ApiErrorAlert` (default-deny on the wire)
- [X] T088 [US4] Admin pre-screening grant management: extend `apps/admin/src/hooks/use-lobby-policy.ts` + `apps/admin/src/pages/settings/auto-admit.tsx` (or a sibling `apps/admin/src/pages/settings/prescreening.tsx`) with grant/list/revoke for a meeting's assistants; extend `apps/admin/src/test/msw.ts` (depends on T065)
- [X] T089 [US4] Add US4 i18n keys to `apps/web/src/locales/en.ts`/`hi.ts` + `apps/admin/src/locales/en.ts`/`hi.ts`, wire any new route in `apps/web/src/app.tsx`/`apps/admin/src/app.tsx`, and add component tests: `apps/web/src/pages/lobby/lobby.test.tsx` (extend — assistant view hides intake summary, ungranted "not permitted" state, host override affordance) and `apps/admin/src/pages/settings/auto-admit.test.tsx` (extend — grant/revoke) — via typed MSW handlers (depends on T086, T087, T088)

**Checkpoint**: All seven user stories independently functional — pre-screening with field-level privacy, host override precedence, and grant revocation proven by the SC-007/SC-008 critical-path suites.

---

## Phase 10: Real-time channel (socket.io `/lobby`) — cross-cutting after the REST plane

**Goal**: A push-only socket.io `/lobby` gateway re-emits committed REST deltas so the host queue and
a waiting person update without polling (within a couple of seconds — SC-002), with handshake auth
scoping each principal to entitled rooms; the REST poll remains the fallback; the test suite never
opens a live socket (the recording in-memory adapter from T022).

**Why a dedicated phase after the stories**: the gateway carries **no mutations** (R1) — every story's
authoritative behavior is the REST plane already built and tested. The gateway is a thin push shim
layered on top; sequencing it last keeps each story's REST slice independently deliverable and the
gateway's single unit test focused. (The `LobbyRealtimePort` was defined in Foundational so the
services already publish deltas through it.)

### Tests (write FIRST — must fail before implementation)

- [X] T090 [P] Gateway unit test `apps/api/test/lobby-gateway.spec.ts` — against the **recording in-memory `LobbyRealtimePort` adapter** (no live socket): assert handshake auth resolves the three token classes (`access` member with `lobby:read` → may join `lobby:{meetingId}`; `meeting_host` → host room for that meeting; `guest_session` → only `arrival:{arrivalId}`, never the staff room), that a failed-verify or a guest attempting the staff room is disconnected (default-deny, Article VI), and that a committed mutation publishes the correct typed delta (`lobby:arrival_waiting`/`arrival_decided`/`arrival_left`/`room_changed`/`flag_added` + own `arrival:state`) per realtime.md (R1/R2)

### Implementation

- [X] T091 Create the socket.io gateway `apps/api/src/lobby/lobby.gateway.ts` (`@WebSocketGateway({ namespace: '/lobby' })`, mounted only when `LOBBY_REALTIME_ENABLED`): handshake authenticator that verifies `socket.handshake.auth.token` via the existing `TokenService` and resolves the principal DB-authoritatively exactly as the HTTP guards do (re-checking membership/`lobby:read` and, for assistants, a live grant), joins entitled rooms, and disconnects on failure; `lobby:subscribe` (re-checks entitlement) and `lobby:heartbeat` (refreshes `lastSeenAt`) client→server handlers; no admit/deny/lock socket event (R1/R2)
- [X] T092 Create the gateway-backed `LobbyRealtimePort` default adapter (in `apps/api/src/lobby/lobby-realtime.port.ts` or a sibling `lobby-realtime.gateway-adapter.ts`) that publishes each typed delta to the right socket.io room, and bind it in `apps/api/src/lobby/lobby.module.ts` as the default `LobbyRealtimePort` (tests override with the recording adapter); confirm `apps/api/src/main.ts` needs no extra bootstrap beyond the gateway (socket.io is wired by the `@WebSocketGateway` decorator) — add the gateway to `LobbyModule` providers (depends on T091)
- [X] T093 [P] Web lobby socket hook `apps/web/src/hooks/use-lobby-socket.ts`: a thin `socket.io-client` hook that connects with the session/access token, subscribes to the meeting room, and **invalidates the TanStack Query cache** on each delta (the socket is a push hint; the REST read reconciles — R1/R14); add lobby socket fixtures to `apps/web/src/test/msw.ts` (or a sibling socket-fixtures util) and wire the hook into `apps/web/src/pages/lobby/host-console.tsx` + `waiting.tsx` so live deltas refresh the views (Article XX contract-driven mocks; the component tests stay on MSW + fixtures, no live socket) — NOTE: the hook is wired into `host-console.tsx`; the participant `waiting.tsx` relies on the REST poll (`useOwnArrival` `refetchInterval`) as its real-time mechanism (the gateway emits the per-arrival `arrival:state` event; the poll is the contract-guaranteed fallback, R2/FR-021) so no socket subscription is needed there to flip the view
- [X] T094 [P] Web socket-hook component test `apps/web/src/pages/lobby/lobby-socket.test.tsx`: a simulated delta fixture triggers a cache invalidation/refetch so a new arrival appears and an admit decision flips the waiting view without a manual reload (SC-002), and disabling the socket falls back to the REST poll (FR-021) — via fixtures, no live socket (depends on T093)

**Checkpoint**: real-time push layered cleanly on the REST plane; SC-002 propagation provable via fixtures; REST poll fallback intact.

---

## Phase 11: Polish & Cross-Cutting Concerns

**Purpose**: Audit-catalog completeness, the cross-cutting tenant-isolation + default-deny suites,
i18n/a11y completeness, the deferred-dependency closure note, the quickstart walkthrough, and the
final full gate.

- [X] T095 [P] Lobby audit-catalog completeness test `apps/api/test/lobby-audit-catalog.spec.ts`: assert every action string in `LOBBY_ACTIONS` (packages/shared/src/audit.ts) is emitted by at least one code path (assert against the typed constructors in `apps/api/src/audit/lobby-events.ts`), guaranteeing SC-010 has no silent gaps as the feature grows (depends on T017 + all backend phases)
- [X] T096 [P] Lobby tenant-isolation suite `apps/api/test/lobby-tenant-isolation.spec.ts` (CRITICAL PATH, SC-011) — two orgs seeded; every lobby surface (queue read, admit/deny/flag/override, room read/lock/unlock, auto-admit rule CRUD, pre-screening grant CRUD, and the arrival self-read scoped by token `org` claim) returns 404/empty/refused for foreign resources — cross-tenant ids indistinguishable from nonexistent across all five new tenant-owned models; a foreign `:orgId` → 404 (FR-032, Article VII)
- [X] T097 [P] Lobby default-deny + auditor-write suite `apps/api/test/lobby-default-deny.spec.ts` (SC-007/SC-010-AS5) — a PARTICIPANT/AUDITOR (and an ungranted ASSISTANT) attempting any lobby write → 403 (`PERMISSION_DENIED`/`PRESCREEN_NOT_GRANTED`) **and** the denial recorded (`lobby.action_denied`); an AUDITOR holds zero lobby permissions; default-deny is observable in the trail (FR-031)
- [X] T098 [P] Intake-summary unavailable test `apps/api/test/lobby-intake-unavailable.spec.ts` (SC-012) — with the default `NullIntakeSummaryAdapter` returning null, the host `ArrivalViewDto` still carries claimed name/reason/invite-status/timestamps and the row renders; the absence of a reason or summary never blocks admission (FR-027); bind a test `IntakeSummaryPort` returning a summary and assert it appears for the host but not the assistant (cross-checks R11/T078)
- [X] T099 [P] 002-token-accepted seam test `apps/api/test/lobby-join-token-seam.spec.ts` (plan "Capability this feature OWNS") — a `guest_session`/`meeting_host` token minted by the real feature-002 `/join/participant` and `/join/host` flow is accepted by `POST /lobby/arrivals`, proving the 002→003 seam is live (no token re-minting in 003)
- [X] T100 [P] i18n completeness pass: every new screen string resolved from `apps/web/src/locales/{en,hi}.ts` and `apps/admin/src/locales/{en,hi}.ts` — no hardcoded literals (lint/grep check; cross-cutting); participant-facing labels default to the tele-therapy vocabulary (Article II + MVP-vertical standing decision) while the six underlying roles stay invariant — VERIFIED via grep: all `lobby.*`/`autoAdmit.*`/`prescreen.*` keys exist in both en + hi; participant labels use "Practitioner" (HOST) per the tele-therapy vocabulary
- [X] T101 [P] WCAG 2.2 AA review + fixes on the lobby surfaces — `apps/web/src/pages/lobby/host-console.tsx` (queue, admit/deny, lock, ARIA live region for new arrivals) and `apps/web/src/pages/lobby/waiting.tsx` (status states): labels, focus management, error/live-region announcements, contrast, keyboard-only completion (cross-cutting acceptance criterion, FR-002/FR-019) — IMPLEMENTED: queue is an ordered list (`<ol>`/`<li>` with per-row `aria-label`), every input/button has an associated `<label>`/accessible name, new arrivals announce via a polite `role="status"`/`aria-live="polite"` region, the participant status flips via `aria-live` (polite for waiting/admitted, assertive for denied), and typed errors render via `role="alert"`
- [X] T102 Verify the deferred-dependency seams are recorded and testable: add/confirm focused notes/tests that the `IntakeSummaryPort` (010/011), `LobbyNotificationPort` (016), `InviteDirectoryPort` (002 per-invitee), `RoomCapacityPort` (015/002), and the audit `AuditRecorder` (009) are consumed via ports with safe defaults and replaced — not rebuilt — when their owning feature lands (plan "Deferred dependencies"); the media handoff (004) is the typed `mediaHandoff` seam on `ArrivalSelfDto` with no SFU token minted (C7) (depends on T018–T021, T017)
- [X] T103 Final client regeneration + drift check: `pnpm --filter @repo/api-client generate`; commit the final `packages/api-client/src/schema.ts` + `apps/api/openapi.json`; verify the web/admin MSW layers still typecheck against the final schema (Articles XI/XIX/XX) (depends on all backend phases)
- [ ] T104 [P] Execute the `specs/003-lobby-admission/quickstart.md` walkthrough against the dev stack (the US1+US2 happy path + the real-time manual check with `LOBBY_REALTIME_ENABLED` on/off) and check off its expected outcomes; SC-002 propagation timing (admit reflected in the waiting view within a couple of seconds) observed manually here (not CI-automatable — the equivalent contract behavior is covered by the integration suites and the T094 fixture test)
- [X] T105 Quality gates from repo root: `pnpm -r typecheck && pnpm -r lint && pnpm -r test && pnpm -r build` — all green before the stage reports success (Article XVIII) (depends on all prior tasks) — ALL FOUR GATES GREEN: typecheck (6/6 projects), lint (6/6), test (api 270 / web 73 / admin 38 / shared 24 / database 18 / api-client 1 = 424 passing), build (6/6; web's >500 kB chunk-size advisory is pre-existing, not an error)

---

## Dependencies & Execution Order

### Phase dependencies

- **Setup (Phase 1)**: no dependencies — T001 (api deps) / T002 (web dep) / T003 (env example) /
  T004 (env loader) can start immediately; T004 should land before any service reads the new env.
- **Foundational (Phase 2)**: depends on Setup. **Blocks all user stories.** Internal order:
  T005 → T006 → T007 → T008 (database + partial index) → T009 → T010 (tenant registration + test);
  T011/T012 → T013 → T014 (shared); T015, T016, T017 → T017b (api foundation — T017 and T017b both
  need T012; T017b is sequential, it edits the single recorder file and must land before any lobby
  audit event is emitted); T018–T022 (ports, independent — all [P]).
- **US1 (Phase 3)**: after Foundational. **First story (MVP core)** — the held waiting room + admit/deny
  + the pure engine + the role-projection mapper; everything else reuses its arrival lifecycle, engine,
  and mapper.
- **US2 (Phase 4)**: after US1 (lock acts on the room + arrival lifecycle; adds the engine's
  `REFUSE_LOCKED` caller). Critical-path SC-004 lock suite here.
- **US7 (Phase 5)**: after US1 + US2 (audit completeness/append-only proof spans the actions those
  stories emit; later stories' actions are asserted as they land — the suite is structured around
  `LOBBY_ACTIONS`). The constructors + recorder allowlist already shipped in Foundational, so this is
  the cross-cutting proof, completing the **MVP cut (US1+US2+US7)**.
- **US3 (Phase 6)**: after US1/US2 (adds the engine's `AUTO_ADMIT` branch + the capacity seam + rule
  CRUD; reuses the admit transition). The full precedence truth table + capacity suite here.
- **US6 (Phase 7)**: after US3 (invite status feeds the auto-admit rule inputs; surfaces on the US1
  queue). Independent of US5 — may run in parallel.
- **US5 (Phase 8)**: after US2 + US3 (fast-path bounded by lock state + join window; reuses the
  `ADMITTED` transition; the idle sweeper enforces cleanup). Critical-path SC-009 re-admission suite.
- **US4 (Phase 9)**: after US1 + US3 (pre-screening layers a grant + field-level privacy + host
  override on the admit/deny core and the policy service). Critical-path SC-007/SC-008 suites.
- **Real-time (Phase 10)**: after the user-story REST plane (the gateway re-emits committed REST
  deltas; it carries no mutations). The `LobbyRealtimePort` shipped in Foundational so services
  already publish through it; this phase adds the gateway + the web socket hook.
- **Polish (Phase 11)**: after all desired stories + real-time; T105 is the final gate.

### Within each user story

API test tasks ([P], must fail first) → backend implementation → `@repo/api-client` regeneration →
frontend pages ([P]) → route/i18n wiring → frontend tests. Backend always precedes client
regeneration; client regeneration always precedes frontend (binding rule, Articles XI/XIX). The pure
engine + mapper tests (T023/T041/T056/T078) are unit tests with no HTTP and no client dependency.

### Critical path (plan Constitution Check XV + Testing section)

Foundational (T005–T022) → default-deny held waiting room (T024) → room-lock typed refusal (T042) →
audit completeness + append-only (T051/T052) → auto-admit precedence (T056/T057) → re-admission
(T072) → host-override concurrency (T080) → tenant isolation (T096). These carry required tests and
must never be deferred.

---

## Parallel Examples

```text
# Phase 2, after T007 (migration) + T013 (shared barrel) land — independent foundational tracks:
Track A: T008 → T009 → T010          (partial index + tenant registration + test, packages/database)
Track B: T014                        (shared rbac matrix test)
Track C: T015, T016, T017 → T017b    (error codes / token-seam verify / lobby audit constructors;
                                      T017b widens the runtime recorder allowlist after T017, sequential)
Track D: T018, T019, T020, T021, T022 (the six ports + default adapters — all different files)

# Phase 3 (US1): the pure-engine unit test + the integration suites in parallel, before implementation:
T023 admission-policy-engine.spec.ts | T024 us1-waiting-admit-deny.spec.ts | T025 us1-deny-reattempt-dedup.spec.ts

# After T035 (client regen), US1 web pages in parallel:
T037 lobby/host-console.tsx | T038 lobby/waiting.tsx

# Phase 6 (US3): the truth-table + integration + seam suites in parallel:
T056 engine precedence | T057 us3-auto-admit | T058 us3-policy-crud-tenant | T059 lobby-capacity-seam

# Phase 9 (US4): the projection unit + the three integration suites in parallel:
T078 arrival-view-projection | T079 us4-prescreening | T080 us4-host-override-concurrency | T081 us4-grant-revocation

# Phase 11: the cross-cutting suites in parallel:
T095 audit-catalog | T096 tenant-isolation | T097 default-deny | T098 intake-unavailable | T099 join-token-seam

# Story-level parallelism after the MVP cut (US1+US2+US7) completes (if capacity allows):
Developer A: Phase 6 (US3) → Phase 7 (US6) | Developer B: Phase 8 (US5) | Developer C: Phase 9 (US4)
```

---

## Implementation Strategy

1. **Foundation first** (Phases 1–2): additive schema + migration + the partial unique index, tenant
   registration, shared RBAC/audit extensions, error codes + lobby audit constructors + the recorder
   allowlist, and the six deferred-dependency/internal ports with safe defaults — nothing downstream
   works without it.
2. **MVP safety slice = US1 → US2 → US7** (Phases 3–5): a held waiting room with per-person admit/deny
   (US1), a room lock with a typed refusal (US2), and the cross-cutting audit proof (US7) — the
   minimum that delivers the safety + evidentiary guarantee for every regulated vertical. Stop, run
   the SC-004 lock suite + the audit-completeness/append-only suites + the quickstart US1+US2 flow,
   validate, demo.
3. **V1 slice = US3 → US6 → US5** (Phases 6–8): auto-admit rules with deterministic precedence + the
   capacity seam (US3), invite-status surfacing (US6), and the re-admission fast-path + idle sweep
   (US5) — the SC-005/SC-009 critical-path suites convert them to proof.
4. **V1/V2 slice = US4** (Phase 9): assistant pre-screening grants + field-level privacy projection +
   host override — the SC-007/SC-008 critical-path suites.
5. **Real-time push** (Phase 10): the socket.io `/lobby` gateway layered on the REST plane (push-only;
   tests use the recording adapter, no live socket), then **Polish** (Phase 11). Each checkpoint is
   independently deliverable; the audit trail accumulates from Phase 3 because the recorder + lobby
   constructors ship in Foundational.
6. **Every phase ends green**: `pnpm -r typecheck && pnpm -r lint && pnpm -r test && pnpm -r build`
   (Article XVIII) — T105 is the final full-gate run.

Explicitly **deferred** (spec Assumptions / Out of Scope — not built here, documented seams):
knock-to-request on already-locked rooms, breakout-room admission, and waiting-room chat; the media
session itself (004, consumed via the `mediaHandoff` seam — no SFU token minted); intake-form
authoring/content (010/011, read-only via `IntakeSummaryPort`); out-of-app notification delivery (016,
in-app real-time only, intent emitted via `LobbyNotificationPort`); the hash-chained audit storage
(009, events emitted through the existing `AuditPort`); consent as a pre-entry gate (011/012);
numeric capacity/plan-limit values (015/002, enforced via `RoomCapacityPort` when configured).

---

## Acceptance-criteria → test-task traceability (Article XV)

| Spec criterion | Covered by |
|---|---|
| US1-AS1 (arrival held WAITING, not connected) | T024 |
| US1-AS2 (host queue shows name/reason/invite/wait + arrival notification) | T024 |
| US1-AS3 (admit → ADMITTED, media handoff, removed, audited) | T024 |
| US1-AS4 (deny → DENIED, not connected, audited) | T024 |
| US1-AS5 (denied re-attempt → WAITING, never auto-admitted) | T025 |
| US1-AS6 (FIFO order, longest-waiting identifiable) | T025 |
| US2-AS1 (host locks → locked + recorded) | T042 |
| US2-AS2 (new arrival to locked room → ROOM_LOCKED, not queued) | T042 |
| US2-AS3 (host sees room locked) | T042 |
| US2-AS4 (unlock → normal admission resumes, recorded) | T042 |
| US2-AS5 (unlocked room holds normally; already-waiting still admittable) | T042 |
| US2-AS6 (lock before host present → rejected + recorded) | T043 |
| US3-AS1 (role rule auto-admits, recorded auto with rule) | T057, T056 |
| US3-AS2 (invite-status rule: invitee admitted, unknown held) | T057, T056 |
| US3-AS3 (no rule → held, default-deny) | T056, T057 |
| US3-AS4 (conflict → deny/hold wins, deterministic) | T056 |
| US3-AS5 (locked beats auto-admit) | T056, T057 |
| US3-AS6 (auto vs manual distinguishable) | T057, T067 |
| US4-AS1 (granted assistant acts, attributed) | T079 |
| US4-AS2 (ungranted assistant denied + recorded) | T079 |
| US4-AS3 (assistant view omits host-only intake fields) | T078, T079 |
| US4-AS4 (host override wins, recorded) | T080 |
| US4-AS5 (assistant flag surfaced to host) | T079 |
| US4-AS6 (concurrent host/assistant deterministic, no ambiguous state) | T080 |
| US5-AS1 (dropped rejoin in-window unlocked → re-admitted, no re-queue) | T072 |
| US5-AS2 (dropped rejoin after lock → not silently re-admitted) | T072 |
| US5-AS3 (rejoin after window → MEETING_ENDED) | T072 |
| US5-AS4 (previously-denied returner → held, no fast-path) | T072 |
| US5-AS5 (re-admission distinguished from first admission) | T072 |
| US6-AS1 (invitee labeled INVITED) | T068 |
| US6-AS2 (unknown link-holder labeled UNKNOWN) | T068 |
| US6-AS3 (invite-status rule treats each differently) | T068 |
| US6-AS4 (indeterminate → UNKNOWN, never assumed invited) | T068 |
| US7-AS1 (every action audited w/ actor/target/action/timestamp/correlation) | T051 |
| US7-AS2 (events reconstruct chronological access history) | T052 |
| US7-AS3 (no application edit/delete path — append-only) | T052 |
| US7-AS4 (auto-admission records the rule, not a human) | T051 |
| US7-AS5 (denied/out-of-role action itself recorded) | T097, T079 |
| FR-003 (OPEN policy → proceed directly, entry still recorded; waiting-room-only action on OPEN → 409) | T023, T025a |
| FR-010 (host may admit a previously-denied arrival later; later decision supersedes, recorded) | T025b |
| SC-001 (100% held by default, none reach media without recorded admission) | T023, T024 |
| SC-002 (decision reflected in waiting view within seconds — real-time) | T094 (fixture), T104 (manual) |
| SC-003 (denied never slip in on original link) | T025 |
| SC-004 (locked refuses new, already-waiting still actionable) | T042 |
| SC-005 (unmatched held; conflicts → documented precedence) | T056 |
| SC-006 (FIFO ordered, consistent under concurrency) | T025 |
| SC-007 (assistant withheld host-only fields; ungranted denied+recorded) | T078, T079, T097 |
| SC-008 (host override wins 100%; no contradictory state) | T080 |
| SC-009 (re-admit direct unlocked; not silent when locked) | T072 |
| SC-010 (all actions audited, no gaps, append-only) | T051, T052, T095 |
| SC-011 (zero cross-org exposure across all surfaces) | T096 |
| SC-012 (panel renders without intake summary; absence never blocks) | T098 |
| SC-013 (capacity seam: configured refuses, unconfigured proceeds) | T059 |

---

## Notes

- [P] tasks = different files, no dependency on an incomplete task.
- [Story] label maps each task to its user story for traceability; Setup/Foundational/Real-time/Polish
  carry no story label (per the checklist format).
- Every user story is independently completable and testable; API test tasks are written first and
  must fail before implementation (Article XV; admission is the highest-coverage critical path).
- Backend → `@repo/api-client` regeneration → frontend is a binding order (Articles XI/XIX); frontends
  consume `@repo/api-client` only and mock HTTP from the generated OpenAPI via openapi-msw (Articles
  XIX/XX). The socket `/lobby` channel is push-only and NOT in the OpenAPI contract (realtime.md) — it
  never gates client regeneration; the web socket hook is a transport for push deltas reusing the
  generated DTO types.
- Mutations stay on the REST plane through the existing guard chain + `ValidationPipe` +
  `AppExceptionFilter` + `AuditRecorder`; the gateway adds zero new authorization surface (R1/R2).
- Deferred dependencies (009 audit hardening, 010/011 intake, 012 consent, 015/002 capacity, 016
  notification delivery, 004 media handoff, 002 per-invitee invite directory) are consumed via ports
  with safe defaults and recorded in plan.md "Deferred dependencies" — replaced, not rebuilt, when
  their owning feature lands. This feature OWNS no stub left by 001/002 to replace (plan "Capability
  this feature OWNS"); T099 proves the 002 join-token seam is live.
- Standing decisions recorded: real-time lobby via NestJS socket.io gateway (push-only, REST
  authoritative); default-deny held waiting room; precedence lock > deny/hold > admit > default-hold;
  room lock = host-present control with a typed `ROOM_LOCKED` (409); FIFO queue; assistant
  pre-screening grant-gated at the service layer with host override always winning; re-admission
  fast-path bounded by lock + join window; field-level privacy via a single role-aware projection;
  `@nestjs/schedule` + `FOR UPDATE SKIP LOCKED` idle sweeper.
- Commit after each task or logical group; stop at any checkpoint to validate a story independently.
