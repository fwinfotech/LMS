# Contract: Breakout membership (assign / move / return / observe / my-placement)

Controller: `apps/api/src/breakout/breakout-membership.controller.ts` (PUBLIC,
token-verified in-handler). Service: `breakout-membership.service.ts` (assign/move),
`breakout-return.service.ts` (the shared return-all path used by the manual close and
the timer sweeper), `breakout-observer.service.ts` (visible host/assistant join).

Membership is **server-authoritative** (FR-007): every write updates the single
`BreakoutMembership` row (guarded) and re-credentials the participant to the target
room via 004's `MediaServerPort` (the returned `mediaToken` is **never stored**).
All write endpoints are **host-authorized (default-deny)** except `GET …/me`.

---

## `POST /session/:meetingId/breakouts/assign` — assign a participant to a breakout

Place a participant into a breakout for the first time (or re-place) (FR-005).
Host-only. Equivalent to a move from the main room.

**Request body**
```ts
interface AssignRequest {
  sessionToken: string;   // the 002 host session token (in-body, the 006 write pattern)
  participantId: string;  // ParticipantMediaState.id (the placed participant)
  roomId: string;         // the target breakout room
}
```

**Response `200`**
```ts
interface MovePlacementDto {
  participantId: string;
  roomId: string | null;          // the target room (null = main room)
  role: 'MEMBER' | 'OBSERVER';
  assignedAt: string;             // ISO
  // The placed participant's OWN credential is delivered to THEM via GET …/breakouts/me
  // and the realtime breakout:moved event to their identity room — NOT to the host here
  // (default-deny on the wire; a host never receives another's media token).
}
```
> Host endpoints return the **placement** (who→where) but not the participant's media
> token. The placed participant obtains the **target-room credential** from
> `GET …/breakouts/me` (identity-scoped). This mirrors 006's rule that a host never
> receives a participant's private payload on the wire.

**Errors** — `403 BREAKOUT_NOT_PERMITTED` (non-host or a participant trying to
self-assign; recorded); `404 NOT_FOUND` (participant not in this session); `409
BREAKOUT_NOT_OPEN`; `409 BREAKOUT_CLOSED` (target room closed, FR-009). **Audit** —
`breakout.assigned`; `BreakoutEvent` ASSIGNED (targetRoom).

---

## `POST /session/:meetingId/breakouts/move` — move a participant between rooms

Move a participant from their current room to another, **including back to the main
room** (`roomId: null`) (FR-005). Host-only. Takes effect promptly: the source-room
credential is voided (server membership change + short TTL) and a **target-room
credential** is minted.

**Request body**
```ts
interface MoveRequest {
  sessionToken: string;   // the 002 host session token (in-body, the 006 write pattern)
  participantId: string;
  roomId: string | null;  // target breakout room; null = move back to the MAIN room
}
```

**Response `200`** — `MovePlacementDto` (the new placement; the participant's
target-room credential is delivered to them via `GET …/breakouts/me` + the
`breakout:moved` event).

**Idempotent** — moving a participant to the room they are already in is a no-op
`200` (same placement). **Errors** — `403 BREAKOUT_NOT_PERMITTED` (non-host /
self-move; recorded); `404 NOT_FOUND`; `409 BREAKOUT_CLOSED` (target room closed →
rejected or, by configured policy, redirected to main with a clear reason, FR-009).
**Audit** — `breakout.moved` (newValue: source→target room ids); `BreakoutEvent`
MOVED (sourceRoom→targetRoom).

**Media-plane-unavailable reconcile (SC-006)** — the membership row is written to
the target regardless of whether the media switch completes; the participant's
intended room is the row, and on reconnect they join the room the row names (R6) —
never stranded between rooms.

---

## `GET /session/:meetingId/breakouts/me` — my placement + target-room credential

Auth: `Authorization: Bearer <session-token>` (the read-endpoint header convention).
The **participant's own** authoritative placement and the credential for the room
the server says they are in (FR-007/FR-024). The only membership endpoint a
non-host may call; returns **only the caller's** placement (never another's,
confidentiality FR-015).

**Response `200`**
```ts
interface MyBreakoutPlacementDto {
  meetingId: string;
  breakoutSessionId: string | null;   // null when no breakout session is open
  roomId: string | null;              // the room the caller is in (null = main room)
  roomName: string | null;            // the breakout's name (null = main room)
  role: 'MEMBER' | 'OBSERVER';
  // The target-room media credential (reuses 004's MediaServerPort; never stored).
  mediaToken: string | null;          // null when in the main room (use the 004 token endpoint)
  serverUrl: string | null;
  expiresAt: string | null;           // ISO
  // Membership-scoped breakout roster (who ELSE is in MY breakout, incl. any
  // visibly-joined host/assistant OBSERVER) — only when the caller is in a breakout.
  roomMembers: { participantId: string; displayName: string; role: 'MEMBER' | 'OBSERVER' }[];
  timer: BreakoutTimerDto | null;     // remaining time + closing-warning state
}
```
> `roomMembers` **includes any OBSERVER** so the caller can see a host/assistant is
> present (no invisible observation, FR-016). It contains **only** the caller's own
> breakout's members — a non-member of a breakout never receives its roster.

**Errors** — `403 INVALID_TOKEN`; `404 NOT_FOUND` (wrong meeting). No audit (a
self-read is not a trust-relevant action — the 004/006 convention).

---

## `POST /session/:meetingId/breakouts/observe` — host/assistant join a breakout (visible)

A host or assistant **explicitly** joins a breakout to observe (FR-016). They are
re-credentialed to that room like any move and added to the breakout roster as an
`OBSERVER` — **visible to the members**. There is no invisible/monitor path.

**Request body** `{ sessionToken: string; roomId: string }` (`ObserveRequest` — the
in-body host/assistant token + the breakout to join).

**Response `200`** — `MyBreakoutPlacementDto` (the observer's own placement +
target-room credential + the roster the members also see, now including them).

**Errors** — `403 BREAKOUT_OBSERVE_NOT_PERMITTED` (the role may not observe per the
001 permission model — default-deny; recorded); `409 BREAKOUT_NOT_OPEN`; `409
BREAKOUT_CLOSED`. **Audit** — `breakout.observer_joined` (actor host/assistant,
target room + breakout); `BreakoutEvent` OBSERVER_JOINED. The observer **leaves** by
calling `POST …/move` with `roomId: null` (return to main) or another `roomId`;
their leave records `breakout.observer_left` / `BreakoutEvent` OBSERVER_LEFT (FR-017).

> An assistant's ability to observe follows the 001 role/permission model (default-
> deny unless permitted); **no** role bypasses the visibility rule — every observer,
> host or assistant, appears in the roster and is recorded (FR-016/SC-005).
