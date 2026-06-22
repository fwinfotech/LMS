# Contract: Breakout timer (set / extend / clear / end-early)

Controller: `apps/api/src/breakout/breakout-timer.controller.ts` (PUBLIC,
token-verified in-handler). Service: `breakout-timer.service.ts`. Sweeper:
`breakout-timer.sweeper.ts` (the server-authoritative idempotent auto-return, R4).
All endpoints are **host-authorized (default-deny)**.

The timer is **server-authoritative** (Article X): `BreakoutSession.timerEndsAt` is
the single source of truth; clients render the remaining time from it but never own
it. The sweeper drives the closing-warning and the auto-return (the same return-all
path as the manual close — [breakout-lifecycle.md](./breakout-lifecycle.md)).

Wire DTO:
```ts
interface BreakoutTimerDto {
  endsAt: string;                 // ISO — absolute expiry (server truth)
  remainingSec: number;          // server-computed at read time
  closingWarningAt: string;      // ISO — when the grace warning surfaces
  warningEmitted: boolean;       // has the closing warning already fired?
  setByActor: string;            // 'host:<id>' | 'system'
}
```

---

## `PUT /session/:meetingId/breakouts/timer` — set or replace the timer

Set a time limit on the open breakout session (FR-012). Host-only. Setting a timer
when one already exists **replaces** it (an extend is a set to a later time, recorded
as TIMER_EXTENDED when it moves the expiry later).

**Request body** `{ sessionToken: string; durationSec: number }` (`SetTimerRequest` —
the in-body host token; `durationSec` 30..86400, from now).

**Response `200`** `BreakoutTimerDto`.

**Errors** — `403 BREAKOUT_NOT_PERMITTED`; `409 BREAKOUT_NOT_OPEN`. **Audit** —
`breakout.timer_set` (newValue: `{ endsAt }`); `BreakoutEvent` TIMER_SET.

---

## `PATCH /session/:meetingId/breakouts/timer` — extend the timer

Extend the running timer by additional time (FR-013). Host-only. Delays the
auto-return; members see the updated remaining time; auto-return fires at the **new**
expiry (no premature return — edge case).

**Request body** `{ sessionToken: string; extendBySec: number }` (`ExtendTimerRequest`
— the in-body host token; `extendBySec` 1..86400).

**Response `200`** `BreakoutTimerDto`. **Errors** — `403 BREAKOUT_NOT_PERMITTED`;
`409 BREAKOUT_NOT_OPEN`; `409 BREAKOUT_NO_TIMER` (nothing to extend). **Audit** —
`breakout.timer_extended` (oldValue/newValue `{ endsAt }`); `BreakoutEvent`
TIMER_EXTENDED.

---

## `DELETE /session/:meetingId/breakouts/timer` — clear the timer (keep breakouts open)

Remove the time limit without ending breakouts (FR-013 — timing is optional).
Host-only. After clearing, breakouts stay open until a manual return-all.

**Request body** `{ sessionToken: string }` (the in-body host token; DELETE carries
the body the 006 way).

**Response `200`** `{ timer: null }`. **Errors** — `403 BREAKOUT_NOT_PERMITTED`;
`409 BREAKOUT_NOT_OPEN`. **Audit** — `breakout.timer_set` (newValue `{ endsAt: null
}`); `BreakoutEvent` TIMER_SET (cleared).

> **End early** is **not** a timer endpoint — it is `DELETE
> /session/:meetingId/breakouts` (return-all now), which closes breakouts immediately
> regardless of the timer (FR-013). Clearing the timer keeps breakouts open; ending
> early returns everyone.

---

## Server-authoritative auto-return (the sweeper — not an endpoint)

`breakout-timer.sweeper.ts` — `@Cron(EVERY_MINUTE)`, env-gated
`BREAKOUT_TIMER_SWEEP_ENABLED`, with a directly-invocable `sweepDueTimers()` for
deterministic tests (the 006 retention-sweeper pattern). Each run, with `FOR UPDATE
SKIP LOCKED` claims:

1. **Closing-warning** — OPEN sessions where `closingWarningAt <= now AND
   warningEmittedAt IS NULL`: set `warningEmittedAt` (idempotent guard) and emit
   `breakout:closing_warning` to the **members' identity rooms** (FR-013). Surfaces a
   short grace period before auto-return.
2. **Auto-return** — OPEN sessions where `timerEndsAt <= now`: run the shared
   `BreakoutReturnService.returnAll(..., actor=SYSTEM, reason='timer_expired')` —
   guarded `status OPEN→CLOSED`, every membership → `roomId=null`, every room CLOSED.
   **Idempotent / exactly-once** (Article X): a duplicate or overlapping tick's
   guarded update affects 0 rows (no double-return, no error, no re-open of closed
   rooms); a **missed tick** is recovered on the next run (the claim predicate is
   `timerEndsAt <= now AND status=OPEN`), and a missed auto-return is an operational
   incident surfaced by the per-run heartbeat log — never a session left segmented
   indefinitely (SC-008).
3. **Parent ended** — OPEN sessions whose parent `MediaSession.endedAt IS NOT NULL`:
   close them (return any lingering memberships to the main room) so a breakout never
   outlives its parent (FR-002, R6).

**Audit** — the auto-return emits `breakout.timer_expired` + `breakout.returned_all`
+ `breakout.closed` with `actorType=SYSTEM`; `BreakoutEvent` TIMER_EXPIRED +
RETURNED_ALL + CLOSED. The heartbeat log (`{ sweeper: 'breakout-timer', ranAt,
sessionsReturned }`) makes a missed tick detectable (Article X health-monitoring).
