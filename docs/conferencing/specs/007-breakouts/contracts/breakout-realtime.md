# Contract: `/session` real-time — breakout events (push-only)

This feature **adds push events to the existing 004 `/session` socket.io gateway**
(`apps/api/src/media/media.gateway.ts`); it does **not** add a new namespace or any
client→server message (the 005/006 rule). The gateway stays **push-only**: every
authoritative write is a REST endpoint (see the other contracts) that commits and
then re-emits the committed delta; clients treat REST (`GET …/breakouts` and `GET
…/breakouts/me`) as truth and use the socket as a hint (reconcile by
cache-invalidation — the `use-session-socket.ts` pattern). Mounted only when
`SESSION_REALTIME_ENABLED=true`; when off, REST polling is the fallback.

socket.io is outside the OpenAPI HTTP contract by nature; **this document is the
contract** for the breakout events (Article XI is satisfied for the HTTP surface by
OpenAPI; the realtime surface is specified here, as 003/004/005/006 did).

---

## Handshake, authorization, rooms — unchanged from 004/006

The handshake/auth logic is **exactly** 004's (`handleConnection` /
`session:subscribe`): a `meeting_host` / `guest_session` / member-`session:read`
token joins `session:<meetingId>` (host/staff also `session:<meetingId>:staff`) and
its **own identity room** `session:<meetingId>:id:<resolvedIdentityKey>` (added by
006 for PRIVATE chat — reused here for membership-scoped breakout delivery). No new
client→server message is added — `session:subscribe`/`session:heartbeat` cover
breakouts too (breakout state arrives via `GET …/breakouts` + `GET …/breakouts/me`
on subscribe).

**Why the identity room is the confidentiality boundary.** A breakout is private to
its members (FR-015). Membership-scoped breakout events are emitted **only to the
identity rooms of the breakout's current members** (the exact `chatPrivate`
mechanism) — a non-member's socket is not in those rooms, so it never receives the
frame. The breakout's internal state (its roster, its closing warning, a member's
move) is never broadcast to `session:<meetingId>`. Only the **layout** (a breakout
opened/closed; a room created; the timer changed — non-confidential facts) goes to
the whole room / the staff room.

---

## Server → client events (added for breakouts)

All payloads are PII-minimal (display name + ids + state; **never** breakout
content). The gateway is the default `SessionRealtimePort` adapter; the breakout
services publish through the port after each committed REST write. **Membership-scoped
events go only to the affected identity rooms** (default-deny on the wire).

| Event | Room | Payload | Fires when |
|---|---|---|---|
| `session:breakout_state` | `session:<meetingId>` (+ host detail to `:staff`) | `BreakoutStateDelta` | Breakouts opened/closed, a room created, the timer set/extended/cleared, or a full layout snapshot is needed. The whole room converges on the *layout* (FR-024); the host's `:staff` copy carries the membership map. **No** breakout roster on the public channel. |
| `session:breakout_moved` | the moved participant's **identity room** only | `BreakoutMovedPayload` | A participant was assigned/moved (incl. back to main) or a host/assistant observer-joined. Tells **that** participant their new room + that they must re-credential (fetch `GET …/breakouts/me`). Membership-scoped (FR-005/FR-016). |
| `session:breakout_closing_warning` | the members' **identity rooms** | `BreakoutClosingWarningPayload` | The timer reached the grace threshold (FR-013). Only the breakout's members are warned. |
| `session:breakout_returned` | the returned members' **identity rooms** (or `session:<meetingId>` for a full return-all layout flip) | `BreakoutReturnedPayload` | Return-all / timer auto-return moved members back to the main room (FR-006). Each returned participant is told to re-join the main room. |

> Observer presence rides `session:breakout_moved` to the **breakout's existing
> members' identity rooms** as a roster update (so they see the host/assistant
> appear) and to the observer's own identity room (their new placement) — never to
> the whole room. There is no separate "observer" event; presence is a roster fact
> (FR-016).

### Payload shapes

```ts
interface BreakoutStateDelta {
  readonly meetingId: string;
  readonly breakoutSessionId: string;
  readonly status: 'OPEN' | 'CLOSED';
  readonly rooms: { readonly id: string; readonly name: string;
                    readonly status: 'OPEN' | 'CLOSED'; readonly memberCount: number }[];
  readonly timer: {
    readonly endsAt: string;            // ISO
    readonly closingWarningAt: string;  // ISO
  } | null;
  // membershipMap is present ONLY on the copy emitted to session:<meetingId>:staff
  readonly membershipMap?: { readonly participantId: string; readonly roomId: string | null;
                             readonly role: 'MEMBER' | 'OBSERVER' }[];
}

// session:breakout_moved — to the affected participant's identity room ONLY
interface BreakoutMovedPayload {
  readonly meetingId: string;
  readonly breakoutSessionId: string;
  readonly roomId: string | null;       // the room they are now in (null = main room)
  readonly roomName: string | null;
  readonly role: 'MEMBER' | 'OBSERVER';
  readonly reason: 'assigned' | 'moved' | 'observer_joined';
  // The client refetches GET …/breakouts/me to obtain the target-room credential
  // (the token is never sent over the socket).
}

// session:breakout_closing_warning — to the breakout members' identity rooms
interface BreakoutClosingWarningPayload {
  readonly meetingId: string;
  readonly breakoutSessionId: string;
  readonly endsAt: string;              // ISO — auto-return time
  readonly graceSec: number;            // remaining grace window
}

// session:breakout_returned — identity rooms (or whole room for the layout flip)
interface BreakoutReturnedPayload {
  readonly meetingId: string;
  readonly breakoutSessionId: string;
  readonly reason: 'host_return_all' | 'timer_expired' | 'parent_ended';
  // The client rejoins the MAIN room (fetch the 004 token) and clears breakout UI.
}
```

### Port interface additions (`SessionRealtimePort`)

Added to the **existing** `SessionRealtimePort` (`session-realtime.port.ts`); the
no-op adapter (`session-realtime.noop.ts`) and the gateway implement them; tests bind
a recording adapter and assert the deltas (no socket opened — the 004/005/006
approach).

```ts
export interface SessionRealtimePort {
  // ...existing 004/005/006 methods...

  /** Breakout layout changed (broadcast; host detail to the staff room). */
  breakoutState(meetingId: string, delta: BreakoutStateDelta): void;
  /** A participant/observer was placed/moved — to their identity room ONLY. */
  breakoutMoved(meetingId: string, identityKeys: readonly string[], payload: BreakoutMovedPayload): void;
  /** The closing-warning — to the breakout members' identity rooms. */
  breakoutClosingWarning(meetingId: string, identityKeys: readonly string[], payload: BreakoutClosingWarningPayload): void;
  /** Return-all/auto-return — to the returned members' identity rooms (or null = whole room). */
  breakoutReturned(meetingId: string, identityKeys: readonly string[] | null, payload: BreakoutReturnedPayload): void;
}
```

The gateway implements `breakoutMoved`/`breakoutClosingWarning`/`breakoutReturned`
by emitting to `identityRoom(meetingId, key)` for each key (the existing helper); the
`membershipMap` on `breakoutState` is emitted to the staff room only.

---

## Consistency & reconciliation (FR-024/SC-013)

- **Server-authoritative**: clients never own breakout membership / timer truth. The
  socket delivers committed deltas; `GET …/breakouts` + `GET …/breakouts/me` are the
  reconciliation source.
- **Concurrent control actions**: two co-hosts moving the same participant resolve
  deterministically — each move is a guarded single-row update; the last committed
  write is the membership truth, and both co-hosts converge via the re-emitted
  `breakout_state`/`breakout_moved` deltas (no contradictory state, SC-013).
- **Mid-session join / reconnect**: on `session:subscribe` the client refetches
  `GET …/breakouts/me`, so a (re)joining participant immediately lands in the room the
  server says they belong to — not a stale client view (R6).
- **Null-guarded emit**: the gateway `server` is undefined in unit tests that bind
  the recording adapter; every emit is null-guarded (the 004 pattern).

---

## Media plane is separate

The actual breakout audio/video does **not** traverse this gateway or the API. On a
move, the participant's client leaves the source SFU room and joins the target room
using the `serverUrl` + the **target-room** `mediaToken` from `GET …/breakouts/me`
(the room-scoped credential — research R2). This gateway carries only the breakout
**control/membership** state.
