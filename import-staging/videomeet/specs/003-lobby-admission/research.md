# Research: Lobby, Waiting Room & Admission Control (003)

Phase 0 of `/speckit.plan`. Resolves every item on the feature's `/speckit.clarify` focus list and
every technology choice the design depends on. Each entry: **Decision → Rationale → Alternatives
considered**. The spec's `## Clarifications` (C1–C8) already records the *behavioral* resolutions
adopted overnight; this file records the *technical* decisions that realize them on the existing
scaffold (apps/api NestJS 11 ESM, Prisma 7 + `@prisma/adapter-pg`, the feature-001 guard chain, the
feature-002 join flow).

Tags: `R#` decisions are referenced from plan.md, data-model.md, and contracts/.

---

## R1 — Real-time transport: NestJS WebSocket gateway (socket.io)

**Decision.** Add a NestJS WebSocket gateway backed by `@nestjs/websockets` +
`@nestjs/platform-socket.io` (socket.io v4). One gateway namespace `/lobby`; clients join a
**room per meeting** (`lobby:{meetingId}` for staff, `arrival:{arrivalId}` for the individual
waiting person). The gateway is the **push** channel only; every state mutation goes through the
same request-scoped HTTP services + `AuditRecorder` so the socket never becomes a second source of
truth (Article X — server-authoritative). The HTTP REST surface is the authoritative read/write
plane; the gateway emits deltas after a committed mutation.

**Rationale.** The feature-specific standing decision mandates "Real-time lobby via NestJS WebSocket
gateway (socket.io)". socket.io gives rooms, reconnection, and heartbeat out of the box, which the
multi-actor queue (host + assistants + the affected arrival) needs (FR-033). Keeping mutations on
HTTP (not on socket events) means the existing `ValidationPipe`, `AppExceptionFilter`, guard chain,
and audit emission are reused verbatim — the gateway adds zero new authorization surface to audit.
Pure-JS dependency (no native build), so no `pnpm-workspace.yaml allowBuilds` change is required.

**Alternatives considered.**
- *SFU data channel (LiveKit) for lobby signaling* — rejected: media plane is feature 004 and no
  live SFU runs tonight (standing decision); coupling admission to the SFU would invert the
  control-plane/media-plane split (C7) and block 003 on 004.
- *Raw `ws` gateway* — rejected: we would re-implement rooms, acks, and reconnection that socket.io
  already provides; socket.io is the ecosystem default for `@nestjs/websockets`.
- *SSE / long-poll only* — kept as the **degradation fallback** (see R2), not the primary, because
  bidirectional acks and per-arrival targeting are cleaner over socket.io rooms.

## R2 — Gateway authentication & the "no live socket in tests" seam

**Decision.** Authenticate the socket **on handshake** by verifying a token passed in
`socket.handshake.auth.token` against the existing `TokenService`, accepting three token classes:
- `access` (org member: host/assistant/admin) → resolve account + ACTIVE membership exactly as
  `AuthGuard` does (DB-authoritative), then authorize against the lobby permission matrix (R5);
- `meeting_host` session token (host who joined via link, feature-002 `/join/host`) → host scope for
  that meeting only;
- `guest_session` token (participant, feature-002 `/join/participant`) → may subscribe **only** to
  its own `arrival:{arrivalId}` room, never the staff queue room.

Connections that fail verification are disconnected immediately (default-deny, Article VI). The REST
layer is fully usable **without** any socket (poll `GET …/lobby` / `GET …/lobby/me`), so automated
tests exercise admission logic over HTTP and never open a socket — the gateway is a thin push shim
with its own focused unit test. A `LobbyRealtimePort` abstracts "publish delta to room X"; the
default adapter is the socket.io gateway, and tests bind a **recording in-memory adapter**.

**Rationale.** Mirrors feature-002's seam discipline (ports with default adapters; external/IO
concerns mocked in tests — see `notification.port.ts`). Verifying on handshake reuses the exact
DB-authoritative principal resolution that makes 001 revocation immediate (R7 of 001), so a revoked
session/grant cannot keep a live socket privileged beyond the next mutation broadcast. Polling
fallback satisfies "in-app visibility never depends solely on an external channel" (FR-021) and
keeps the test suite deterministic (Article XV) without a socket client.

**Alternatives considered.**
- *Per-message auth on every socket event* — unnecessary: sockets carry no mutations (R1), only
  subscriptions; handshake auth + room membership is sufficient and simpler to reason about.
- *A new global WsAuthGuard wired into the HTTP guard chain* — rejected: the HTTP `AuthGuard`
  assumes an Express request; a gateway guard would duplicate it. A small handshake authenticator in
  the gateway that *calls* `TokenService` + the same Prisma lookups avoids divergence.

## R3 — Admission decision engine & precedence (auto-admit vs lock vs deny)

**Decision.** A single pure `AdmissionPolicyService.evaluate(arrival, room, rules)` returns one of
`PROCEED_OPEN | HOLD | AUTO_ADMIT | REFUSE_LOCKED` deterministically with this precedence (spec
C1/FR-018/FR-003): **room admission policy `OPEN` → `PROCEED_OPEN`** (no waiting room — the arrival
proceeds directly while the entry is still recorded for the timeline, FR-003; the room is never
`OPEN`-and-locked because lock is a waiting-room control); else **room locked → `REFUSE_LOCKED`**
(wins over everything); else **any matching deny/hold rule → `HOLD`**; else **any matching admit rule
→ `AUTO_ADMIT`**; else **`HOLD` (default-deny, FR-017)**.
Rules match on `role` (the arrival's resolved org role, or `GUEST` for unauthenticated link-holders)
and/or `inviteStatus` (`INVITED | UNKNOWN`). Capacity (R8) is checked **after** an `AUTO_ADMIT` or a
manual admit decision, never as a rule. The function is side-effect-free and unit-tested across the
full precedence truth table (SC-005).

**Rationale.** Encoding precedence as one ordered pure function (not scattered `if`s across handlers)
makes the safety guarantee provable and the audit deterministic (Article I; SC-005). Deriving
"domain" from role/invite rather than a third rule dimension is the spec's C1 resolution
(domain-restricted invites are a feature-001 concern surfaced here through `inviteStatus`/`role`),
avoiding duplication of the 001 domain model (build-order discipline).

**Alternatives considered.**
- *Priority integers on rules* — rejected: ad-hoc numeric priorities are hard to audit and let a
  permissive rule outrank the lock; a fixed lock>deny>admit order is auditable and matches C1.
- *Admit-wins-on-conflict* — rejected: violates default-deny (Article VI) and the lawyer scenario.

## R4 — Invite-status resolution (invited vs unknown link-holder)

**Decision.** Compute `inviteStatus` per arrival at queue time. A member arrival authenticated by an
`access` token whose ACTIVE membership is in the meeting's org is `INVITED` when they are the host or
a recognized member of the org (org membership *is* the invite signal for staff); a guest
(participant link) is `INVITED` only when their resolved identity maps to a known invitee for the
meeting, else `UNKNOWN`. Because feature 002 issues **shared participant links** (not per-invitee
tokens) and a per-invitee model is not yet built, the MVP resolver treats **all guest link-holders
as `UNKNOWN`** and members by role; `INDETERMINATE → UNKNOWN` always (FR-018a, default-deny posture).
A `InviteDirectoryPort` abstracts "is this resolved identity a recognized invitee for meeting M?"
with a default adapter returning `false` for guests (so they are `UNKNOWN`); a later per-invitee
feature replaces the adapter without reshaping the queue.

**Rationale.** Honors FR-018a ("when invite status cannot be determined, treat as unknown, never
assume invited") and the build order: per-invitee invitations to *meetings* (vs org invitations,
which 001 owns) are not an existing capability, so we depend on a port with a safe default rather
than inventing the model here. Staff-by-role still enables the US3 "auto-admit staff" rule today.

**Alternatives considered.**
- *Add per-invitee meeting-invite rows now* — rejected: that is meeting-invitation modeling (a 002
  extension/owned elsewhere); building it here violates the strict build order and SCOPE rule.
- *Assume invited when an email matches* — rejected: guests present a display name only (Article III,
  002 `/join/participant`), there is no email to match; assuming invited breaks default-deny.

## R5 — Authorization: who may act on the lobby (permission matrix extension)

**Decision.** Add four permissions to `packages/shared/src/rbac.ts`:
`lobby:read` (view a meeting's queue), `lobby:admit` (admit/deny/re-admit arrivals),
`lobby:lock` (lock/unlock the room), `lobby:policy:manage` (configure auto-admit rules &
pre-screening grants). Grants:
- **OWNER/ADMIN**: all four (org-policy administration + may act per org policy, FR-031).
- **HOST**: `lobby:read`, `lobby:admit`, `lobby:lock` for **own** meetings (own-scope enforced at the
  service/data layer, mirroring 002's HOST own-meeting filter); plus `lobby:policy:manage` for own
  meeting-level pre-screening grants.
- **ASSISTANT**: holds `lobby:read`, `lobby:admit` so the role-only guard admits it; the **live
  pre-screening grant** is the service-layer gate (FR-019b), exactly as 002 gates the Assistant's
  delegated scheduling at the service layer (the matrix admits the role; the grant decides the call).
- **PARTICIPANT / AUDITOR**: none of the four (Participant cannot control admission; Auditor is
  read-only — any write attempt is denied **and recorded**, FR-031). Auditor's existing `audit:read`
  covers reconstructing the timeline through feature 009's read surface, not a lobby write.

Host/Assistant control endpoints use the existing `@OrgScoped()` + `@RequirePermission(...)` chain.
`lobby:lock` and `lobby:policy:manage` are **not** added to `PRIVILEGED_PERMISSIONS` (no MFA step-up):
locking is an in-session safety control a host must perform instantly, and the host may be acting on
a `meeting_host` session token rather than a full member session.

**Rationale.** Reuses the executable FR-017-style matrix as the single authorization source (Article
VI); frontends import the same matrix to hide/disable controls (never to authorize). The
"role admits, grant decides" split for ASSISTANT is the established 002 pattern, so the guard stays
simple and the per-meeting grant is auditable at the point of action.

**Alternatives considered.**
- *Gate Assistant purely in the guard via the grant* — rejected: the guard is role/permission-only
  by design (it has no per-meeting context); per-resource checks belong at the service layer (R8 of
  001).
- *One coarse `lobby:manage` permission* — rejected: separation of duties (Article VI) wants
  read/admit/lock/policy distinguishable so an Assistant grant can confer admit without lock/policy.

## R6 — Participant-facing actions without a member session

**Decision.** The waiting participant and the link-joined host are authenticated by the feature-002
session tokens, not an access token. Their lobby endpoints (`POST …/lobby/arrivals` to begin
waiting, `GET …/lobby/me` to read own status, `POST …/lobby/leave`) are declared `@Public()` and
verify the `guest_session` / `meeting_host` token **in the handler** via `TokenService`, exactly as
feature-002's `JoinController` does. They never touch `TenantPrismaService` (which requires an
`@OrgScoped` member request); instead they use the raw `PrismaClient` scoped explicitly by the
`org`/`meetingRef` claims already inside the verified token.

**Rationale.** This is the precise pattern feature 002 already uses for `/join/participant` and
`/join/host` (both `@Public()`, both verify session tokens in-handler). It keeps Article III
low-friction (no account for participants) while remaining attributable (the `guest_session` carries
the `GuestIdentity` id for audit `actorGuestId`). Tenant scoping is still enforced — by the token's
`org` claim feeding an explicit `where: { organizationId }` — so there is no cross-tenant exposure
(Article VII, FR-032).

**Alternatives considered.**
- *Issue access tokens to guests* — rejected: would give guests a member session and break the
  account-free guarantee; the `guest_session` purpose exists precisely to avoid this.
- *Make these `@OrgScoped`* — rejected: `@OrgScoped` resolves org from the actor's membership; guests
  have none. Token-claim scoping is the correct mechanism (and what 002 does).

## R7 — Arrival lifecycle, state machine & idempotency

**Decision.** Model the arrival as a `LobbyArrival` row with an enum state
`WAITING | ADMITTED | DENIED | LEFT` plus a boolean `readmission` marker and `droppedAt` to express
the admitted→dropped→re-admitted path (C3). All transitions are **guarded `updateMany(where: {state})`**
(the exactly-once pattern proven by 002's `ReminderSweeper`), so concurrent host/assistant actions on
the same arrival resolve deterministically (host override wins; otherwise last-write-wins) and never
land in a contradictory state (FR-028, SC-008). De-duplication: a partial unique index on
`(meetingRef, resolvedIdentityKey)` for **non-terminal** rows guarantees one live queue entry per
person across duplicate/concurrent link opens (FR-004) — re-arrival after LEFT/DENIED creates a fresh
row (history preserved). Invalid transitions (admit an arrival who LEFT, lock when not permitted)
throw `INVALID_LOBBY_STATE` (409) with no change (Article XII).

**Rationale.** Reuses the established guarded-transition + unique-index idempotency idioms (002), so
the concurrency guarantees are the same ones already tested. A partial unique index (Postgres
`WHERE state IN ('WAITING','ADMITTED')`) is the standard way to allow historical terminal rows while
forbidding duplicate live entries. Append-only history (never UPDATE a terminal row's identity) keeps
the audit reconstruction faithful (FR-030).

**Alternatives considered.**
- *Single mutable row per (meeting, identity), overwritten on re-arrival* — rejected: loses the
  reconnect-vs-first-entry distinction (FR-023/SC-009) and the deny-then-return history.
- *Optimistic version column* — rejected: the guarded `updateMany(where state)` already gives
  compare-and-set semantics without an extra column.

## R8 — Capacity enforcement seam (feature 015/002)

**Decision.** A `RoomCapacityPort.capacityFor(meetingId)` returns `number | null` (null = no cap).
Admission (manual or auto) counts current `ADMITTED` arrivals inside the same transaction and refuses
with `LOBBY_CAPACITY_REACHED` (409) when admitting would exceed the cap; null ⇒ proceed (FR-034,
C8). Default adapter returns `null` (permissive), mirroring `UnlimitedPlanLimitsAdapter`.

**Rationale.** Plan/tier caps are owned by feature 015 and per-meeting caps by 002 (build order);
this feature enforces a *configured* value via a port with a permissive default and records the seam,
exactly as 002 handles plan limits. Counting inside the admit transaction makes the
"concurrent admit of the last slot" edge case (spec Edge Cases) safe.

**Alternatives considered.**
- *Read a capacity column off Meeting now* — rejected: no such column exists and adding billing/tier
  semantics here crosses feature boundaries; the port keeps 003 decoupled.

## R9 — Audit: lobby event catalog through the existing AuditPort

**Decision.** Add a `LOBBY_ACTIONS` catalog to `packages/shared/src/audit.ts` and a typed
constructor module `apps/api/src/audit/lobby-events.ts` (mirroring `meeting-events.ts`). Actions:
`lobby.arrival_waiting`, `lobby.admitted`, `lobby.auto_admitted`, `lobby.denied`, `lobby.readmitted`,
`lobby.left`, `lobby.room_locked`, `lobby.room_unlocked`, `lobby.policy_updated`,
`lobby.prescreen_granted`, `lobby.prescreen_revoked`, `lobby.prescreen_action`, `lobby.host_override`,
`lobby.action_denied`. `auto_admitted` uses `actorType: 'SYSTEM'` and records the matched rule id
(attributable automated entry, FR-029/SC-010-AS4). The API recorder's `KNOWN_ACTIONS` allowlist is
extended to include `LOBBY_ACTIONS`. Event payloads structurally exclude any PII beyond the claimed
display name + reason (FR-043 scrub already in `AuditRecorder`).

**Rationale.** Feature 001 established the single `AuditPort` + per-feature typed constructor
pattern, and 002 extended it (`MEETING_ACTIONS`) without touching the storage. 003 does the same: it
*emits* through the existing recorder; when feature 009 lands the hash-chained store, these events
flow through it unchanged (the recorded Article XIV exception). Typed constructors keep tokens/secrets
out of payloads by construction.

**Alternatives considered.**
- *A separate lobby audit table* — rejected: violates the single tamper-evident log (Article XIV);
  one `AuditEvent` stream is what feature 009 hardens and feature 009/timeline reconstructs.

## R10 — Intake summary & notification seams (features 010/011, 016)

**Decision.** Two ports with safe stubs:
- `IntakeSummaryPort.summaryFor({ organizationId, meetingId, arrivalIdentityKey })` →
  `IntakeSummary | null`; default adapter returns `null` ("no summary available"). The host
  pre-admit panel renders name/reason/invite-status/timestamps regardless (FR-027, SC-012).
- `LobbyNotificationPort.someoneWaiting(intent)` → emits the "someone waiting" intent; default
  adapter logs only (no push/email), exactly like 002's `LoggingNotificationAdapter`. In-app
  real-time (R1) is independent of this port (FR-021).

**Rationale.** Build-order discipline: intake content is owned by 010/011 and out-of-app delivery by
016. Ports with no-op/`null` defaults let 003 ship its full behavior now and let the owning features
attach later without reshaping 003 (the seam pattern 002 already uses for template/plan/notification).

**Alternatives considered.**
- *Inline a fake intake store* — rejected: would author/store intake content here, which the spec
  Out-of-Scope forbids; a read-only port is the contract.

## R11 — Field-level privacy for assistant pre-screening

**Decision.** The arrival view is serialized by a **viewer-role-aware mapper**: `host` view includes
`{ displayName, reasonForVisit, inviteStatus, arrivedAt, waitingMs, intakeSummary, flags }`;
`assistant` view includes the same set **minus `intakeSummary`** (replaced by an `intakeSummaryRedacted: true`
marker) (FR-024, C2, SC-007). The mapper is the single place that projects an arrival to a DTO, so no
handler can accidentally leak host-only fields; a test asserts the assistant projection never
contains `intakeSummary`.

**Rationale.** Field-level access control as a single projection function (not per-endpoint `delete`s)
makes least-privilege provable (Article VI/IX) and is the mechanism that lets delegation coexist with
PII protection (spec C2). Intake content stays owned by 010/011; 003 only chooses whether to *show*
the already-fetched summary.

**Alternatives considered.**
- *Two separate DTO classes maintained independently* — rejected: drift risk; one projection with a
  role parameter is safer and is unit-testable as a single invariant.

## R12 — Stale waiting-entry cleanup (abandonment) — server-authoritative sweep

**Decision.** A `LobbyIdleSweeper` (`@Cron(EVERY_MINUTE)`, the 002 sweeper idiom) marks `WAITING`
arrivals whose `lastSeenAt` is older than `LOBBY_WAITING_IDLE_SEC` (env, default 120s) as `LEFT`
(guarded `updateMany(where state='WAITING')`), emits `lobby.left`, and publishes a queue delta (R1).
`lastSeenAt` is refreshed by the participant's `GET …/lobby/me` poll and by socket heartbeat. The
sweep also bounds the re-admission fast-path by the join window: a previously-admitted arrival whose
meeting join window has closed is not re-admitted (FR-022/FR-023, refused `MEETING_ENDED`).

**Rationale.** Abandonment handling must be server-authoritative and idempotent (Article X); the
exact `FOR UPDATE SKIP LOCKED` / guarded-transition sweeper from 002 applies. Keeps the host queue
free of stale "waiting" ghosts (FR-005) without trusting a client "I left" beacon as the only signal.

**Alternatives considered.**
- *Rely solely on a client unload beacon* — rejected: unreliable (closed laptop, lost network); the
  sweep guarantees eventual cleanup. The explicit `POST …/lobby/leave` is an optimization on top.

## R13 — Re-admission fast-path identity binding

**Decision.** Re-admission keys off the same `resolvedIdentityKey` used for de-dup (R7): a returning
person whose most recent terminal row for the meeting is `ADMITTED`-then-dropped (has `droppedAt`,
no later DENIED) is fast-pathed to `ADMITTED` with `readmission=true` **iff** the room is unlocked
and inside the join window; otherwise they re-queue (`WAITING`) or are refused (`REFUSE_LOCKED`)
(C3, FR-023). A previously `DENIED` returner gets a fresh `WAITING` row, never the fast-path.

**Rationale.** Directly implements C3/FR-023 and SC-009. Using the existing identity key keeps the
"is this the same person?" judgment consistent with de-dup, and the room-lock/window guards preserve
the host's hard safety control (Article I).

**Alternatives considered.**
- *Cookie/localStorage "I was admitted" flag trusted by the server* — rejected: client-owned
  admission truth violates Article X; the server decides from its own `LobbyArrival` history.

## R14 — Frontend: host console + participant waiting view

**Decision.** Host/assistant lobby UI lives in `apps/web` (host runs sessions there) as a route under
the meeting (`pages/lobby/`), using TanStack Query v5 over the generated `@repo/api-client` for
read/act and a thin socket.io client hook (`use-lobby-socket.ts`) for live deltas, invalidating the
query cache on each delta. The participant waiting view is a `@Public` route reachable straight from
the 002 join flow. New i18n keys (en + hi) for every string; an ARIA live region announces new
arrivals (Article cross-cutting a11y, FR-002/FR-019). `apps/admin` gets an auto-admit-policy editor
under settings. MSW handlers (generated from OpenAPI) plus lobby socket fixtures back the component
tests (Article XX).

**Rationale.** Matches the established split (web = participant + host meeting surfaces; admin = org
configuration), the TanStack-Query-over-generated-client rule (Article XIX), and the contract-driven
mock rule (Article XX). Cache-invalidation-on-delta keeps the socket a pure push hint while HTTP stays
authoritative (R1).

**Alternatives considered.**
- *Put the host console in `apps/admin`* — rejected: hosts operate live sessions, which is `apps/web`
  territory; admin is for org-wide config (the policy editor).
- *Drive the queue purely from socket payloads* — rejected: would duplicate server truth on the
  client; invalidate-and-refetch keeps one source of truth.

## R15 — Migration strategy (additive only)

**Decision.** One additive Prisma migration (`pnpm --filter @repo/database migrate:dev -- --name
lobby_admission`) adding the new enums, models, indexes, and back-relations on `Organization` /
`Meeting` / `MeetingOccurrence` / `GuestIdentity`. No existing feature-001/002 model is modified
except adding **back-relation fields** (required by Prisma for the new FKs) — no column renames,
drops, or type changes. New tenant-owned models are registered in
`packages/database/src/tenant.ts TENANT_OWNED_MODELS` and exported from `packages/database/src/index.ts`.
The append-only nature of `AuditEvent` is unchanged (lobby events reuse it).

**Rationale.** Article XVI (migrations are the source of truth) + the task rule "additive migration
only; never rewrite other features' models". Registering new models in the tenant set is what keeps
Article VII enforcement automatic for the new tables.

**Alternatives considered.**
- *Reuse `GuestJoinAuthorization`/`GuestIdentity` rows as the queue* — rejected: those model the 001
  attribution anchor, not an admission decision with state/lock/precedence; overloading them would
  entangle two features' lifecycles. A dedicated `LobbyArrival` keyed to the existing identity is
  cleaner and still attributable.
