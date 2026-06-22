# Phase 0 — Research: Breakout Rooms & Session Segmentation

**Feature**: `007-breakouts` | **Date**: 2026-06-12 | **Spec**: [spec.md](./spec.md)

This document resolves every `/speckit.clarify` focus item for feature 007, the
feature-specific standing-decision questions, and the integration patterns the
plan depends on. The four clarify-focus items were already resolved in the spec's
**Clarifications** section (C1–C9) in autonomous mode; this file records the
**engineering** decisions (the *how*) with rationale and the alternatives weighed,
in the format Decision / Rationale / Alternatives.

No `NEEDS CLARIFICATION` remains: every unknown is resolved below against the
constitution, the standing decisions, and the established seams from features
001–006 (inspected: `apps/api/src/media/*`, `apps/api/src/chat/*`,
`packages/database/prisma/schema.prisma`, `packages/shared/src/audit.ts`,
`packages/database/src/tenant.ts`).

---

## R1 — Module placement: BreakoutModule as a 004 sibling (like ChatModule)

**Decision.** Ship a new **`BreakoutModule`** under `apps/api/src/breakout/` that
**imports `MediaModule`** (to reuse the `MediaServerPort` token-mint seam and the
exported `SESSION_REALTIME_PORT`) and `AuditModule`/`AuthModule`/`RbacModule` — the
**exact shape of feature 006's `ChatModule`** (a 004 *sibling*, not an extension of
`MediaModule`). It is NOT folded into `apps/api/src/media/`.

**Rationale.** Feature 006 set the precedent: a feature that *reuses* 004's media
plane + gateway but adds its own bounded domain (its own models, controllers,
services, sweeper) is a sibling module that imports `MediaModule` and publishes
through the shared `SESSION_REALTIME_PORT` (see `chat.module.ts` lines 39–58).
Breakouts are a larger domain than screen-share (which genuinely *extends* the room
and lives inside `media/`): breakouts own a lifecycle (open→close), membership,
per-room credentialing, a timer/sweeper, and a chat-scope seam. A sibling module
keeps `media/` focused on "who is in the room / who may share" and keeps the
breakout control surface coherent and independently testable. The `MediaServerPort`
is `@Injectable` and provided by `MediaModule`; importing `MediaModule` exposes it
(it is already exported transitively via providers — confirmed it is a provider,
and we will **export** it from `MediaModule` so `BreakoutModule` can inject it, the
same way `SESSION_REALTIME_PORT` is exported today).

**Alternatives considered.**
- *Extend `MediaModule` (the 005 approach).* Rejected: 005 is a true room
  extension (share track on the same credential); 007 adds a whole new resource
  tree (rooms, memberships, timer) and a sweeper — folding it into `media/` would
  bloat that module and blur the 004 boundary. The 006 sibling pattern fits better.
- *A standalone module that re-implements token minting.* Rejected (Article V, the
  standing decision): breakouts MUST reuse 004's `MediaServerPort` credential model
  per sub-room — a second token path would be a second auth scheme (Article VI risk).

**Seam note.** `MediaModule` currently `exports: [SESSION_REALTIME_PORT]`. The plan
adds `MEDIA_SERVER_PORT` to that `exports` array so `BreakoutModule` injects the
**same** token-mint adapter (no duplicate binding, one role→grant mapping).

---

## R2 — Each breakout is a media sub-room; moving re-issues a scoped credential (C5)

**Decision.** A breakout's media sub-room is a **distinct SFU room name derived
from the parent room name**: `"<parentRoomName>__brk_<breakoutRoomId>"` (and the
main room is the parent `MediaSession.roomName`, unchanged). Moving a participant
calls `MediaServerPort.mintToken({ roomName: <targetRoomName>, identity, displayName,
participantRole, ttlSec })` to **mint a new short-lived, role-scoped credential
scoped to exactly the target room**; the previous room's credential is **revoked by
expiry + server-side membership change** (the client is instructed to disconnect
from the source room and reconnect to the target with the new token). The server
NEVER stores the token (consistent with 004/005).

**Rationale.** This reuses 004's `MediaServerPort` and its `AccessToken` grant —
the credential is scoped to **exactly one room** and bound to the identity (see
`media-server.port.ts` lines 113–137: `addGrant({ roomJoin: true, room: ... })`).
A per-breakout room name namespaced under the parent keeps SFU rooms unique and
org-scoped (the parent `roomName` is already `org_…__mtg_…[__occ_…]` and globally
`@unique`). Because the credential is room-scoped, a participant **cannot reach a
breakout they are not credentialed for** — the SFU itself rejects a token for a room
the grant does not name (default-deny at the media plane, reinforcing the
server-side membership check). LiveKit revocation-on-move: the prior token is
short-TTL (`MEDIA_TOKEN_TTL_SEC`, default 300s) and the client is told to leave the
source room; for an immediate hard cut LiveKit's `RoomServiceClient.removeParticipant`
exists, but **no live SFU runs in dev/tests** so the authoritative truth is the
server's membership row + the issued target credential (the reconcile path covers
the media-plane-unavailable case, R6).

**LiveKit "sub-room" shape.** LiveKit has no nested-room primitive; the idiomatic
"breakout" is a **separate room** on the same server (the spec's "sub-room /
track-group" is satisfied by a separate, parent-namespaced room). This is exactly
how LiveKit's own breakout guidance models it. Track-groups within one room were
considered and rejected (R3).

**Alternatives considered.**
- *One SFU room + selective subscription / track-groups for confidentiality.*
  Rejected: confidentiality would then depend on the SFU correctly filtering
  subscriptions per participant — a single mis-subscription leaks a privileged
  breakout (Article VI/VII). Separate rooms make confidentiality a property of the
  **credential** (you have no token for a room you are not in), which is far stronger
  and matches the "membership-scoped, server-side, default-deny" requirement
  (FR-015). The standing decision explicitly says "sub-room/track-group via the 004
  MediaServerPort; moving re-issues a scoped media token" — a separate room per
  breakout is the safe reading.
- *Re-use the parent credential with an added breakout claim.* Rejected: the
  participant would still hold a parent-room grant while in a breakout (could rejoin
  the main room's media), breaking membership-scoping.

---

## R3 — Server-authoritative membership is the single source of truth (C9, FR-007)

**Decision.** The authoritative truth of "which room is this participant in" is a
**`BreakoutMembership` row** (one current row per participant per breakout session,
holding `roomId = <breakoutRoomId> | null` where `null` means the main room).
Assign/move/return-all/auto-return/observer-join are **writes to this row** inside a
guarded transaction; the issued credential is a *consequence* of the row, never the
other way round. A re-credential that the media plane cannot complete does not
change the row — the participant's intended room is the row, and reconnection +
the reconcile sweeper drive the client to the room the row names (R6).

**Rationale.** Articles X/XIII (server-authoritative state; clients never own truth)
and the headline no-stranded guarantee (FR-006/FR-007/SC-006). Mirrors 004 exactly:
`ParticipantMediaState.connectionState` is server truth and the client reconnects to
the server-named room (gateway `participantIdFor`; sweeper reconciliation). The
breakout membership is the analogous authoritative fact for *which* room.

**Alternatives considered.**
- *Store room membership only on the SFU.* Rejected: no live SFU in dev/tests, and
  it would make the SFU the source of truth (Article X violation) and confidentiality
  unprovable after the fact.
- *Derive membership from the latest issued credential.* Rejected: a credential is
  short-lived and not stored; it cannot be the durable membership truth.

---

## R4 — Server-authoritative breakout timer: an idempotent @nestjs/schedule sweeper (C3, FR-012/FR-013)

**Decision.** A timed breakout session stores `timerEndsAt` (absolute UTC instant)
and `closingWarningAt` (= `timerEndsAt − BREAKOUT_CLOSING_WARNING_SEC`) on the
**`BreakoutSession`** row. A **`BreakoutTimerSweeper`** (`@Cron(EVERY_MINUTE)`,
env-gated `BREAKOUT_TIMER_SWEEP_ENABLED`, **directly invocable** `sweepDueTimers()`
for tests) claims due rows with **`FOR UPDATE SKIP LOCKED`** in bounded batches and:
(a) for sessions past `closingWarningAt` and not yet warned, sets `warningEmittedAt`
and emits a closing-warning delta (idempotent on the null-check); (b) for sessions
past `timerEndsAt` and still `OPEN`, performs the **same return-all path** as the
manual action via a shared `BreakoutReturnService.returnAll(..., actor=SYSTEM)`
(guarded `updateMany` on `status: OPEN → CLOSED` → exactly-once). The host can
**extend** (`PATCH …/timer` rewrites `timerEndsAt`/`closingWarningAt`, recorded) or
**end early** (the manual return-all, recorded).

**Rationale.** This is the **exact pattern** of 006's `ChatRetentionSweeper` and
004's `SessionReconcileSweeper` (`@Cron` + `SKIP LOCKED` + guarded `updateMany` +
heartbeat log + a directly-invocable method for deterministic tests). Article X is
satisfied: server-authoritative, idempotent (a duplicate tick's guarded update
affects 0 rows → no-op; a missed tick is recovered on the next run because the claim
predicate is `timerEndsAt <= now AND status = OPEN`), bucketed by due-time, and
health-monitored (heartbeat). The standing decision names "server-authoritative
breakout TIMER (Article X, idempotent sweeper) drives auto-return."

**Idempotent exactly-once auto-return.** Return-all flips `BreakoutSession.status`
`OPEN → CLOSED` with a guarded `updateMany(where: { id, status: 'OPEN' })`; only the
winning writer proceeds to re-credential members back to the main room and close the
rooms. A re-run sees `status = CLOSED` and the guard yields 0 → it neither
double-returns nor re-opens closed rooms (SC-008). Member re-credentialing to the
main room is itself idempotent (membership row set to `roomId = null`, guarded).

**Scheduler choice.** `@nestjs/schedule` + Postgres `SKIP LOCKED` (the repo
standing decision; BullMQ deferred until scale). The whole app already mounts
`ScheduleModule` (006's sweeper relies on it), so the new `@Cron` fires with no
new infra.

**Alternatives considered.**
- *Client-side countdown that returns on expiry.* Rejected outright (Article X;
  the spec: "clients never own the countdown truth").
- *A `setTimeout`/in-memory timer per session.* Rejected: not durable across a
  restart (a missed tick would strand a session — a P0 per Article X). The DB-claim
  sweeper recovers after a restart.

---

## R5 — Confidentiality is a property of membership + room-scoped credential; observation is visible (C2/C4, FR-015..FR-018)

**Decision.** A breakout's media/chat is reachable **only** by a participant whose
current `BreakoutMembership.roomId` equals that breakout (and the media credential
they hold is scoped to that room). A host/assistant observes a breakout **only by an
explicit "join breakout" action** that writes a `BreakoutMembership` row for them
with `role = OBSERVER` and `isObserver = true` (re-credentialed to the room like any
move); the breakout's roster (built from membership rows) **includes the observer**,
so members see they are present — there is no hidden flag, no silent path. Their
leave (move/return) ends the row and is recorded. Every host/assistant join/leave is
an audit event (`breakout.observer_joined` / `breakout.observer_left`).

**Rationale.** Articles I/VI/VII and the legal/therapy standing decision. Making
confidentiality a property of the **credential** (R2) + the **membership row** (R3)
means it is enforced server-side and at the media plane, not by client filtering
(FR-015 "enforced server-side, not by client-side filtering"). "No invisible
observation" is structural: the only way to receive a breakout's media is to hold a
room-scoped credential, which is only minted by writing a visible membership row;
there is no API that grants a credential without a roster-visible membership.
Recording the join/leave (FR-017) makes any observation **provable** (Article XIV)
without exposing **content** (FR-018) — the audit/event rows store *membership and
actions*, never media/chat bodies (chat bodies stay owned by 006 under its own
rules; the breakout event store, like 005's `ScreenShareEvent`, carries only types
and ids).

**Alternatives considered.**
- *A "monitor" capability that subscribes a host to a breakout without joining.*
  Rejected: that is exactly the invisible-observation path the spec forbids; a
  monitor that members could not see would be unusable for privileged sessions.
- *Mark the observer row hidden but show a generic "someone is observing".*
  Rejected: the spec requires the members can see **who** (the host/assistant) is
  present; a generic indicator is weaker and still a partial-hiding path.

---

## R6 — No-stranded guarantee under media-plane unavailability & reconnect (edge cases, FR-007/FR-009)

**Decision.** Three reconciliation rules, all server-authoritative:
1. **Move during media-plane unavailability.** The membership row is written to the
   target room and the target credential is returned; if the client cannot complete
   the media switch, on reconnect it reads its authoritative room from
   `GET …/breakouts/me` (or the room snapshot) and joins the room the row names — it
   is never left "between rooms" (the row is the single intended-room truth).
2. **Reconnect.** The 004 reconnect path is unchanged for the *main* room; for a
   breakout, the client re-fetches its breakout membership and re-mints a target-room
   credential via the move/return endpoints' read side. The server membership row,
   not a stale client, decides the room.
3. **Race: move into a just-closed breakout.** The move transaction checks
   `BreakoutRoom.status = OPEN` (and `BreakoutSession.status = OPEN`) under the
   guard; a move targeting a closed room is **rejected `409 BREAKOUT_CLOSED`** (or, by
   policy, redirected to the main room) — never placing the participant in an
   orphaned room (FR-009).
4. **Parent session ends.** When `MediaSession.endedAt` is set (the 004 sweeper's
   `endIfEmpty`, or meeting end), any `OPEN` `BreakoutSession` for it is closed by the
   breakout sweeper (claim predicate includes "parent session ended") — a breakout
   never outlives its parent (FR-002).

**Rationale.** Mirrors 004's server-authoritative reconnect + the 005 phantom-share
sweep (the reconcile sweeper already ends a dropped presenter's share; the breakout
sweeper analogously closes an orphaned breakout). All operations are guarded
`updateMany` (idempotent) so retries never double-apply (Article XII).

**Cross-sweeper hook.** The existing `SessionReconcileSweeper.endIfEmpty` (004)
ends an empty `MediaSession`. The breakout sweeper independently claims
`BreakoutSession` rows whose parent `MediaSession.endedAt IS NOT NULL` and closes
them (returning any lingering memberships to `roomId = null`). This keeps the 004
sweeper untouched (no edit to its core loop) while guaranteeing breakouts close with
their parent.

---

## R7 — Auto-assignment: even-distribution + supplied grouping, same membership model (C7, FR-010/FR-011)

**Decision.** `POST …/breakouts/auto-assign` accepts either `{ strategy: "EVEN" }`
(round-robin the currently-connected, non-host participants across the open
breakout rooms) or `{ groups: [{ roomId, participantIds[] }] }` (a supplied
grouping). It produces **exactly the same** `BreakoutMembership` writes +
re-credentialing as N manual assigns, in one transaction, recording one
`breakout.auto_assigned` audit event plus a per-placement `BreakoutEvent` row. A
later manual move overrides the placement (it is just another membership write).
**No** conditional/rule-based assignment and **no** self-selection ship (FR-011);
the membership model is identical to manual, so a V2 conditional mode attaches as a
new *input shape* producing the same writes — no reshape.

**Rationale.** Blueprint phasing (auto-assign = V1; conditional/self-selection =
V2) and Article V. Even distribution is the round-robin every meeting product uses;
a supplied grouping covers "these people together" without inventing a rules engine.

**Alternatives considered.** A weighting/attribute engine — rejected as V2 (the
spec explicitly defers it; building a partial surface adds risk without value).

---

## R8 — Breakout-scoped chat reuses feature 006 via a `BreakoutChatScopePort` seam (C6, FR-014)

**Decision.** Breakout chat is **feature 006's chat scoped to a breakout channel**,
reached through a new **`BreakoutChatScopePort`** (defined in `BreakoutModule`).
Feature 006 owns the chat store, retention, tombstone, moderation, and export;
this feature only supplies the **scope** (the breakout's id) and the **membership**
(who may post/read in that breakout). Tonight the port's **default adapter is a
no-op `UnavailableBreakoutChatAdapter`** (breakout media/membership work without
chat — safe degradation, FR-014/US7-AS6). When 006 is wired for breakout scope, the
adapter binds to a 006-provided implementation **without reshaping** this feature.

**Why a port and not a direct 006 call tonight.** Feature 006's `ChatChannel` is
currently **1:1 with `MediaSession`** (schema line 1010, `mediaSessionId @unique`) —
there is exactly one room channel per media session, no per-breakout channel column.
Wiring breakout chat for real requires a *006-owned* change (a channel scope/kind, or
a breakout-channel relation) which is **006's to make**, not 007's (strict build
order — 006 is already built; 007 must not rewrite 006's models). So 007 defines the
**seam** and ships the safe no-op default; the real binding is a small additive 006
change scheduled when breakout chat is prioritized. This mirrors how 005 deferred the
recording/consent capture to 008/012 behind `ShareRecordingPort` while shipping a
safe default.

**Confidentiality on the wire.** When the real adapter lands, a breakout message is
delivered only to that breakout's members. The gateway already has the exact
primitive: `chatPrivate` emits to per-**identity** rooms (membership-scoped delivery,
not a broadcast). A breakout channel reuses that membership-scoped delivery (emit to
the identity rooms of the breakout's current members), so a non-member never receives
the frame — the same server-side scope rule 006 already enforces for PRIVATE.

**Alternatives considered.**
- *Implement a breakout chat store here.* Rejected hard (FR-014, Article V, build
  order): 006 owns chat; a second store would fork retention/tombstone/export.
- *Add a `breakoutRoomId` column to 006's `ChatMessage` now.* Rejected: that edits a
  *later-built-but-owned-by-006* model from 007 — the wrong feature owns it. The port
  keeps 007 additive and lets 006 make its own additive change later.

---

## R9 — Audit emission through the existing AuditPort; a new BREAKOUT_ACTIONS catalog (C8, FR-023)

**Decision.** Add a **`BREAKOUT_ACTIONS`** catalog to `packages/shared/src/audit.ts`
and a `BreakoutAction` union member on `AuditEventInput.action`; widen the API
recorder's `KNOWN_ACTIONS` allowlist (`audit-recorder.service.ts`) with it; add typed
event constructors `BreakoutEvents.*` in `apps/api/src/audit/breakout-events.ts`
(mirroring `screen-share-events.ts`). Every trust-relevant breakout action is emitted
through the **existing `AuditRecorder`** (the recorded Article XIV exception inherited
from 001 — Postgres-backed until 009's hash-chained backbone lands; same interface, no
event lost). A timer-driven auto-return uses `actorType = SYSTEM`. The actions:

```
breakout.opened          breakout.closed           breakout.room_created
breakout.assigned        breakout.moved            breakout.returned_all
breakout.auto_assigned   breakout.timer_set        breakout.timer_extended
breakout.timer_expired   breakout.observer_joined  breakout.observer_left
breakout.action_denied
```

**Rationale.** Article XIV + the standing decision ("all breakout actions
audited"). This is the same catalog-extension shape 002/003/004/005/006 used (each
added its `*_ACTIONS` array and widened the allowlist). `breakout.action_denied`
captures every default-deny refusal (create/assign/move/return/auto-assign/timer/
observe by a non-permitted actor), satisfying SC-011/SC-012. A separate
**`BreakoutEvent`** domain row (like `ScreenShareEvent`/`ChatModerationEvent`) is
written in the same handler with the same `correlationId` to feed the 013 timeline;
the `AuditEvent` is the tamper-evident record. Neither stores breakout **content**
(FR-018) — only actor, target ids, before/after room, and timestamps.

**Alternatives considered.** A bespoke breakout audit store — rejected (one audit
interface, Article XIV; 009 owns the durable backbone).

---

## R10 — Policy inheritance from the parent (recording/consent/sharing) is read-through, never re-stored (C1, FR-019/FR-020)

**Decision.** A breakout does **not** store any recording/consent/sharing policy of
its own. The breakout's effective posture is **read through the owning features'
seams at the parent-room level** and surfaced on the breakout DTO as inherited
fields:
- **Recording (008)** — reuse the `recordingActive`-style flag already present on the
  004 room state / the 005 `ShareRecordingPort` (`recordingStateFor(meetingId)`); the
  breakout reports the parent's `recordingActive`. Safe default: not recording,
  never weakening, never blocking breakout actions.
- **Consent (012)** — a **`ConsentInheritancePort`** (new, defined in
  `BreakoutModule`) with a default `NoConsentInheritanceAdapter` reporting "no extra
  consent gate" (safe non-weakening default). When 012 lands it reports the parent's
  consent requirement, which the breakout simply *carries* (it does not capture
  consent — 012 owns that).
- **Sharing (005)** — the parent's `ScreenSharePermissionMode` is already owned by
  005's `ScreenShareState` (1:1 with the parent `MediaSession`); a breakout inherits
  it by virtue of operating under the same parent posture. This feature reads it (via
  a thin read on the parent state) for display and **never** exposes a per-breakout
  sharing control.

This feature exposes **no** breakout-level policy *control* that could weaken the
parent (FR-020). Inheritance is by *absence of a separate policy* + read-through.

**Rationale.** The standing decision ("breakouts INHERIT the main room's policies by
default; do not invent separate per-breakout policy") and Articles I/IV. The safest
way to "not weaken the parent posture" is to **store no breakout policy at all** —
there is then nothing to set to a weaker value, and the breakout's posture is
definitionally the parent's. The seams default to non-weakening so an unbuilt owning
feature cannot accidentally relax the posture (FR-020/SC-010).

**Alternatives considered.** Copy the parent posture onto the breakout row at open —
rejected: a copy can drift from the parent (e.g. recording starts after breakouts
open) and creates a settable per-breakout value (a weakening surface). Read-through
has no drift and no weakening control.

---

## R11 — Real-time propagation: reuse the 004 `/session` gateway; add membership-scoped breakout events (FR-024)

**Decision.** Add breakout push events to the **existing `SessionRealtimePort`** and
the `/session` gateway (no new gateway/namespace — the 005/006 rule). Two delivery
scopes, both already supported by the gateway:
- **Whole-room / staff** events (the breakout *layout* changed: opened, closed,
  room created, timer set/extended, the host's view of memberships) → `session:<id>`
  (and host-only details, like the full membership map, to `session:<id>:staff`).
- **Membership-scoped** events (you were moved; your breakout's closing warning;
  returning to main) → the affected participants' **identity rooms** (the exact
  `chatPrivate` mechanism: `emit(identityRoom(meetingId, key), …)`), so a participant
  is told about *their own* transition and a breakout's internal state reaches only
  its members. The breakout *roster* (who is in my breakout) is delivered to the
  members' identity rooms, never broadcast.

New port methods (push-only, like 005/006): `breakoutState(meetingId, delta)`,
`breakoutMoved(meetingId, identityKeys, payload)`, `breakoutClosingWarning(meetingId,
identityKeys, payload)`, `breakoutReturned(meetingId, identityKeys|null, payload)`.
The no-op adapter and the gateway implement them; tests bind the recording adapter
and assert deltas (no socket opened — `SESSION_REALTIME_ENABLED=false`).

**Rationale.** Article X/XIII + FR-024 (server-authoritative live state; no two
participants see contradictory breakout state). The gateway's `identityRoom` already
gives membership-scoped delivery for PRIVATE chat — breakouts reuse it so a
breakout's state is never broadcast to non-members (confidentiality on the wire,
consistent with R5). REST (`GET …/breakouts` and `GET …/breakouts/me`) is the
reconciliation source of truth; the socket is a hint (the 004/005/006 pattern).

**Alternatives considered.** A dedicated `/breakout` namespace — rejected (the
005/006 decision: one gateway, push-only, reuse 004's handshake/auth/rooms).

---

## R12 — Frontend: host control panel + participant in-breakout state over TanStack Query + the session socket

**Decision.** Web (`apps/web`): a **host breakout control panel** (create/name
rooms, assign/move via a roster list, auto-assign, return-all, set/extend timer with
a countdown) and a **participant in-breakout banner** (which breakout you are in, the
countdown + closing-warning, a "returning to main" notice) — all breakout **control**
state over **TanStack Query + `@repo/api-client`** (generated client only, Article
XIX), real-time via the **existing `use-session-socket` hook** extended to invalidate
the breakout queries on the new push events (the 005/006 pattern). The media plane
(leaving the source room, joining the target room with the new token) is handled by
the **LiveKit client SDK directly** (`lib/livekit`), mocked in tests. Accessibility:
the move/return transitions are announced via an `aria-live` region ("you have been
moved to <room>", the closing-warning, "returning to the main room"), focus is
managed across the room switch, and all strings are en+hi i18n keys (FR-026/SC-015).
Admin (`apps/admin`): a read-only "breakouts open / memberships" view from the host
read endpoint. MSW mocks the breakout endpoints from the OpenAPI contract (Article
XX) so the UI is testable before the API is wired.

**Rationale.** The plan prompt's FRONTEND block + Articles XIX/XX + the cross-cutting
accessibility/i18n requirements. Reusing `use-session-socket` keeps one socket and
one reconciliation pattern.

**Alternatives considered.** Drag-and-drop assign (the prompt mentions "drag-assign")
— supported as a UI affordance over the same `POST …/move` endpoint; the MVP can ship
a button/list assign with DnD as a progressive enhancement (no contract change).

---

## R13 — Test strategy: black-box over a booted Nest app, SFU + realtime + chat-scope mocked

**Decision.** API tests are black-box over the booted app (`apps/api/test/helpers.ts`),
`SESSION_REALTIME_ENABLED=false` (no socket; bind the recording `SessionRealtimePort`
adapter to assert deltas — the 004/005/006 approach), the SFU mocked at
`MEDIA_SERVER_PORT` (default local adapter computes a token without connecting; tests
that assert "target-room credential issued" inspect the returned token's room claim or
bind a recording mock), the `BreakoutChatScopePort`/`ConsentInheritancePort` bound to
stubs, and the timer sweeper invoked **directly** (`sweepDueTimers()`) with the clock
advanced (no `@Cron` wait). Critical-path negative tests (Article XV): non-host
control denied + recorded; confidentiality isolation (non-member cannot read a
breakout) + silent-monitoring-attempt negative; visible-observation (observer in the
roster + recorded); no-stranded (return-all/auto-return leaves nobody behind, plus a
media-plane-unavailable reconcile case); idempotent auto-return (re-run/duplicate/
missed-tick); tenant + meeting isolation. Web/admin tests: Vitest + RTL, MSW from the
OpenAPI contract, LiveKit client mocked at `lib/livekit`.

**Rationale.** Matches the established suite shape exactly and keeps the gates green
with **no live SFU/socket** (the standing decision). The directly-invocable sweeper +
clock control makes the timer deterministically testable (the 006 retention-sweeper
precedent).

---

## Summary of resolved decisions

| # | Topic | Decision (short) |
|---|---|---|
| R1 | Module placement | `BreakoutModule`, a 004 *sibling* importing `MediaModule` (006 pattern) |
| R2 | Media sub-room + credential | Separate parent-namespaced SFU room per breakout; move re-mints a target-room-scoped credential via `MediaServerPort` |
| R3 | Membership truth | `BreakoutMembership.roomId` is server-authoritative; credential is a consequence |
| R4 | Timer | `@nestjs/schedule` + `SKIP LOCKED` idempotent sweeper; warning+grace; extend/end-early (Article X) |
| R5 | Confidentiality + visible observation | Confidentiality = membership + room-scoped credential, server-side; observer joins visibly, recorded |
| R6 | No-stranded / reconcile | Row is intended-room truth; closed-room move → 409; breakout never outlives parent |
| R7 | Auto-assign | Even-distribution + supplied grouping; same membership writes; no conditional/self-select (V2) |
| R8 | Breakout chat | `BreakoutChatScopePort` reusing 006; safe no-op default (006 owns the store) |
| R9 | Audit | New `BREAKOUT_ACTIONS` catalog through the existing `AuditPort`; `BreakoutEvent` row for 013 |
| R10 | Policy inheritance | Store no breakout policy; read-through recording/consent/sharing via seams; non-weakening defaults |
| R11 | Realtime | Reuse `/session` gateway; whole-room layout events + identity-room membership-scoped events |
| R12 | Frontend | Host panel + participant banner over TanStack Query + session socket; LiveKit direct; a11y + i18n + MSW |
| R13 | Tests | Black-box; SFU/realtime/chat-scope mocked; sweeper invoked directly; full negative-path matrix |

All Technical-Context unknowns are resolved; Phase 1 (data-model, contracts,
quickstart) proceeds.
