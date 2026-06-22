# Quickstart: Breakout Rooms & Session Segmentation (feature 007)

How to exercise feature 007 locally and verify it against its acceptance criteria
**without a live SFU**. The control plane (lifecycle, server-authoritative
membership, per-room credentialing, the idempotent timer, records) runs and is fully
testable; the media plane (leaving a source sub-room / joining a target sub-room) is
mocked at the `lib/livekit` boundary, so no real media flows in dev/tests. This
feature is a **feature-004 sibling** (the feature-006 `ChatModule` pattern) — the
`/session` gateway and the `MediaServerPort` credential are **reused** (imported from
`MediaModule`), not redefined.

Prerequisites: features 001–006 are in place; Postgres 17 dev DB is up
(`postgresql://videomeet:videomeet@localhost:5434/videomeet`, container
`videomeet-pg`); `pnpm install` has run. Set `DATABASE_URL` before DB-hitting tests.

---

## 1. Database — additive migration

```bash
# from repo root
pnpm --filter @repo/database migrate:dev -- --name breakouts
```

Adds `BreakoutSession`, `BreakoutRoom`, `BreakoutMembership`, `BreakoutEvent` and
enums `BreakoutSessionStatus`, `BreakoutRoomStatus`, `BreakoutMemberRole`,
`BreakoutEventType` (see [data-model.md](./data-model.md)). The generated client
regenerates on `postinstall`. `MediaSession`/`ParticipantMediaState` (004) and all
001–006 models are unchanged (only back-relations are added). No non-declarative SQL
is required for 007 (`BreakoutEvent` is append-only by service convention; hardened
by 009 later).

**Migration ordering (Article XVI):** the new models FK to `MediaSession` (004),
`GuestIdentity`/`Organization` (001) and use the `AuditActorType` enum (001) — the
migration timestamp prefix MUST sort **after** `20260611150602_media_session` (and
after `20260612000000_chat`), so a fresh `prisma migrate deploy` applies them in
dependency order. Verify with a clean-DB `prisma migrate deploy` of all migrations.

Confirm the new models/enums are re-exported from `@repo/database` and that the four
breakout models were added to `TENANT_OWNED_MODELS` (`packages/database/src/tenant.ts`).

## 2. Environment

Add to `apps/api/.env` (and `.env.example`) — both have safe defaults, so dev works
with none set:

```bash
BREAKOUT_CLOSING_WARNING_SEC=60   # grace warning before timer auto-return (FR-013)
BREAKOUT_TIMER_SWEEP_ENABLED=true # mount the @Cron timer sweeper; tests invoke it directly (Article X)
```

The SFU stays mocked: `LIVEKIT_URL` empty ⇒ the breakout credential's `serverUrl` is
`null` ⇒ the client renders "media plane unavailable" and never opens a real
join/publish (the 004 behavior). `SESSION_REALTIME_ENABLED=false` in tests so no
socket opens (bind the recording `SessionRealtimePort` adapter to assert deltas).

## 3. Contract regeneration (Article XI/XIX)

After the API endpoints exist, regenerate + commit the client:

```bash
pnpm --filter @repo/api-client generate   # runs openapi:emit first
```

This refreshes `packages/api-client/src/schema.ts` (committed) with the new
`/session/.../breakouts*` operations so web/admin consume them through
`@repo/api-client` only. MSW handlers for the web tests are generated from the same
OpenAPI document.

## 4. Quality gates (must be green before the stage reports success)

```bash
pnpm -r typecheck && pnpm -r lint && pnpm -r test && pnpm -r build
```

---

## 5. Exercise the control plane (no live media)

All breakout-control endpoints extend `/session` (the 004 base). Use the same
`guest_session` / `meeting_host` token used to mint the 004 media credential (obtain
it via the 003 admission → 004 media-token flow). Examples use the host token for
`<HOST_TOKEN>` and admitted participant tokens for `<P1_TOKEN>`/`<P2_TOKEN>`; `<MID>`
is the meeting id, `<PID>` a `ParticipantMediaState.id`.

```bash
# Host opens breakouts: two named rooms + an optional 5-minute timer (FR-001/FR-012)
curl -s -X POST http://localhost:3000/session/<MID>/breakouts \
  -H 'content-type: application/json' \
  -d '{ "sessionToken": "<HOST_TOKEN>",
        "rooms": [{ "name": "Group A" }, { "name": "Group B" }],
        "timer": { "durationSec": 300 } }'
# → 201 BreakoutStateDto (status OPEN, two rooms, timer)  (breakout.opened + room_created recorded)

# Host assigns a participant to Group A (FR-005)
curl -s -X POST http://localhost:3000/session/<MID>/breakouts/assign \
  -H 'content-type: application/json' \
  -d '{ "sessionToken": "<HOST_TOKEN>", "participantId": "<PID_A>", "roomId": "<ROOM_A>" }'
# → 200 placement  (breakout.assigned recorded)

# The participant reads THEIR placement + the target-room credential (identity-scoped)
curl -s "http://localhost:3000/session/<MID>/breakouts/me" \
  -H "Authorization: Bearer <P1_TOKEN>"
# → 200 { roomId, roomName, mediaToken (target room), roomMembers [...], timer }

# Default-deny: a non-host assign is blocked + recorded
curl -s -X POST http://localhost:3000/session/<MID>/breakouts/assign \
  -H 'content-type: application/json' \
  -d '{ "sessionToken": "<P1_TOKEN>", "participantId": "<PID_B>", "roomId": "<ROOM_B>" }'
# → 403 BREAKOUT_NOT_PERMITTED  (breakout.action_denied recorded)

# Host moves the participant Group A → Group B (re-credentialed to B) (FR-005)
curl -s -X POST http://localhost:3000/session/<MID>/breakouts/move \
  -H 'content-type: application/json' \
  -d '{ "sessionToken": "<HOST_TOKEN>", "participantId": "<PID_A>", "roomId": "<ROOM_B>" }'
# → 200 placement (room B)  (breakout.moved source→target recorded)

# Host AUTO-assigns the rest evenly across the rooms (V1, FR-010)
curl -s -X POST http://localhost:3000/session/<MID>/breakouts/auto-assign \
  -H 'content-type: application/json' \
  -d '{ "sessionToken": "<HOST_TOKEN>", "strategy": "EVEN" }'
# → 200 with placements  (breakout.auto_assigned recorded)

# Host explicitly + VISIBLY joins Group B to observe (FR-016)
curl -s -X POST http://localhost:3000/session/<MID>/breakouts/observe \
  -H 'content-type: application/json' \
  -d '{ "sessionToken": "<HOST_TOKEN>", "roomId": "<ROOM_B>" }'
# → 200 (host now an OBSERVER, VISIBLE in Group B's roomMembers)  (breakout.observer_joined recorded)

# Host extends the timer by 2 minutes (V1, FR-013)
curl -s -X PATCH http://localhost:3000/session/<MID>/breakouts/timer \
  -H 'content-type: application/json' \
  -d '{ "sessionToken": "<HOST_TOKEN>", "extendBySec": 120 }'
# → 200 BreakoutTimerDto  (breakout.timer_extended recorded)

# Host ends breakouts early — return EVERYONE to the main room (FR-006)
curl -s -X DELETE http://localhost:3000/session/<MID>/breakouts \
  -H 'content-type: application/json' \
  -d '{ "sessionToken": "<HOST_TOKEN>" }'
# → 200 { status CLOSED, returnedCount }  (breakout.returned_all + closed recorded; no one stranded)
```

Observe the `/session` push events (`session:breakout_state`,
`session:breakout_moved`, `session:breakout_closing_warning`,
`session:breakout_returned`) by connecting a socket.io client to `/session` with a
token (when `SESSION_REALTIME_ENABLED=true`) — membership-scoped events arrive only
in the affected participant's identity room. See
[contracts/breakout-realtime.md](./contracts/breakout-realtime.md).

**Timer auto-return (no `@Cron` wait).** In tests, advance the clock past
`timerEndsAt` and invoke `BreakoutTimerSweeper.sweepDueTimers()` directly; it
auto-returns everyone exactly once (idempotent — a second call is a 0-row no-op).

## 6. Exercise the UI (mocked media)

`pnpm --filter @repo/web dev`, join a room as host. The room
(`pages/session/room.tsx`) shows a **Breakout panel** (`breakout-panel.tsx`): create
+ name rooms, a roster to **assign/move** participants (button or drag), **auto-assign**,
a **return-all** action, and a **countdown** with extend/end-early. A participant sees
the **in-breakout banner** (`breakout-banner.tsx`): which breakout they are in, the
countdown + the closing-warning, and a "returning to the main room" notice — each
**announced via an `aria-live` region** and focus-managed across the room switch
(WCAG 2.2 AA). With no live SFU the room switch is mocked at `lib/livekit`; the
control state is real (TanStack Query + the session-socket invalidation). Admin
(`apps/admin`) shows a read-only "breakouts open + membership map" view.

---

## 7. Test matrix (Vitest) — acceptance criteria coverage

API black-box specs under `apps/api/test/` (booted Nest app via `test/helpers.ts`;
SFU mocked at `MediaServerPort`; realtime overridden with the recording
`SessionRealtimePort`; `BreakoutChatScopePort`/`ConsentInheritancePort` bound to
stubs; the timer sweeper invoked directly with the clock advanced). Critical paths
carry **negative** tests (Article XV).

| Spec | Proves | SC / FR |
|---|---|---|
| `us1-breakout-create-assign.spec.ts` | Host creates ≥2 named rooms + assigns; each assigned participant is re-credentialed to their sub-room (target-room token) and removed from main; a guest member is attributed by guest identity; create + each assign recorded; cross-org host cannot act. | SC-001, FR-001/FR-002/FR-005/FR-021/FR-022 |
| `us2-breakout-move.spec.ts` | Host moves a participant A→B and B→main; after each, the participant is in exactly the target (re-credentialed) and not the source; move recorded source→target; **media-plane-unavailable reconcile** lands them in the target (no half-move). | SC-002/SC-006, FR-005/FR-007 |
| `us3-breakout-return-all.spec.ts` | Manual return-all brings 100% of members back to main + closes rooms with **zero stranded**; a joined observer is returned too (recorded); a non-host return-all → 403 + recorded; a closed breakout confers no access. | SC-003, FR-006/FR-008 |
| `us4-breakout-confidentiality.spec.ts` | A non-member (another participant, and a host who has **not** joined) cannot read a breakout's roster/state; **silent-monitoring-attempt** has no path (any access requires membership, server-side); a host who joins is **visible** in the roster; observe-join + leave recorded; records carry no content. | SC-004/SC-005, FR-015/FR-016/FR-017/FR-018 |
| `us5-breakout-auto-assign.spec.ts` | Even distribution spreads participants across N rooms (same membership/credential model as manual); a supplied grouping is honored; a later manual move overrides; auto-assign + placements recorded; **no** conditional/self-selection surface exists. | SC-007/SC-016, FR-010/FR-011 |
| `us6-breakout-timer-auto-return.spec.ts` | A timed session runs a server-authoritative countdown; the closing-warning fires once before expiry (grace); on expiry the sweeper auto-returns 100% **idempotently** — returned exactly once across re-run/overlapping/missed-then-recovered ticks, never double-returning/erroring/re-opening; extend delays, end-early returns now; all timer actions recorded. | SC-008, FR-012/FR-013 |
| `us7-breakout-chat-scope.spec.ts` | With the `BreakoutChatScopePort` stub, a breakout message is delivered only to that breakout's members (and a visibly-joined observer), never to main or another breakout; access ends with membership; this feature reuses 006 (the breakout channel is the scope) and implements no chat store; safe degradation when the seam is the no-op default. | SC-009, FR-014 |
| `us8-breakout-policy-inheritance.spec.ts` | With the recording/consent/sharing seams stubbed to a parent posture, each breakout reports the **inherited** posture (recording on / consent required / sharing restricted carry down); **no** per-breakout policy control exists that weakens the parent; a safe non-weakening default when a seam is absent. | SC-010, FR-019/FR-020 |
| `breakout-authz.spec.ts` | **Default-deny across every control** (open/close/create-room/assign/move/return-all/auto-assign/set-or-extend-timer/observe): a non-permitted attempt is blocked with a clear reason and recorded (`breakout.action_denied`); a manipulated client cannot bypass server-side authorization. | SC-011, FR-004 |
| `breakout-tenant-isolation.spec.ts` | No breakout/room/membership/timer/record of one org **or one meeting** is visible or actionable by another across every surface; a HOST cannot act on another host's meeting. | SC-014, FR-022 |

Audit coverage (woven through the above + `us6`): every trust-relevant action
(open/close, room-created, assign, move source→target, return-all manual + timer,
auto-assign with placements, timer set/extend/expire, observer join/leave, denials)
emits a record with actor-or-`SYSTEM`, target, action, before/after where applicable,
timestamp, and correlation id; records are append-only and carry no content (SC-012).
Real-time consistency (SC-013/FR-024): `us2-breakout-move` asserts two co-hosts moving
the same participant resolve **deterministically** to one coherent membership row
(last-write-wins, no contradictory state — the guarded single-row update); the gateway
emit test (`breakout-gateway.spec.ts`) + the web socket-hook test
(`breakout-socket.test.tsx`) assert no two participants see contradictory breakout
state and the layout converges on the re-emitted deltas.

Web/admin specs (`pages/session/breakout.test.tsx`, RTL + MSW + mocked `lib/livekit`):
the host panel creates/names rooms, assigns/moves (calls the generated client),
auto-assigns, returns-all, and shows the countdown; the participant banner shows the
breakout + countdown + closing-warning, announces the move/return via `aria-live`,
manages focus across the room switch (WCAG 2.2 AA), and uses en+hi i18n keys
(SC-015). No template/conditional/self-selection affordance is present (SC-016).

---

## 8. What you should NOT see (boundaries)

- **No breakout content in records** — `BreakoutEvent`/`AuditEvent` carry ids, types,
  and before/after room/timer values only; no media/chat bodies (FR-018/SC-012).
- **No per-breakout policy** — no recording/consent/sharing control that could weaken
  the parent; posture is read-through (FR-019/FR-020). Recording stays inherited
  (008/012/005 own it).
- **No invisible observation** — there is no endpoint that grants a breakout
  credential without writing a roster-visible membership; a host/assistant who
  observes is always in the roster (FR-016/SC-005).
- **No breakout chat store here** — breakout chat is 006's, scoped via the
  `BreakoutChatScopePort` (FR-014); the default adapter is a safe no-op.
- **No conditional/rule-based or self-selection assignment, no breakout templates**
  (V2, FR-011/FR-027/SC-016) — assignment is host-driven (manual + simple group auto).
- **No second socket namespace** — breakouts ride the existing `/session` gateway,
  membership-scoped via the identity rooms.
- **No participant stranded** — return-all and timer auto-return always bring every
  member back to main; a breakout never outlives its parent (FR-002/FR-006/SC-003).
