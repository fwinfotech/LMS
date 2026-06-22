# Contract: Errors — Breakout Rooms & Session Segmentation (007)

Typed error envelope (the 001–006 `AppException` shape): every failure is
`{ statusCode, code, message, correlationId }`. Codes are added to
`apps/api/src/common/error-codes.ts`. The global exception filter renders the
envelope; the frontend maps `code` to an i18n message (Articles XIII/XIX). 403 =
default-deny / not permitted; 409 = invalid state transition (Article XII), never a
silent coercion.

## Error code catalog

| HTTP | `code` | When | Recorded? |
|---|---|---|---|
| `403` | `INVALID_TOKEN` | The session token does not resolve / wrong meeting for the token. | no (auth pre-check) |
| `403` | `BREAKOUT_NOT_PERMITTED` | A **non-host** attempted a host-only control (open/close/create-room/assign/move/return-all/auto-assign/set-or-extend timer), or a participant attempted to self-assign/self-move. Default-deny (FR-004). | **yes** — `breakout.action_denied` + `BreakoutEvent` ACTION_DENIED |
| `403` | `BREAKOUT_OBSERVE_NOT_PERMITTED` | A role (e.g. an assistant without the permission) attempted to observe a breakout; the 001 permission model denies it. Default-deny (FR-016). | **yes** — `breakout.action_denied` |
| `404` | `NOT_FOUND` | The meeting/participant/room is not visible to the caller (wrong meeting, cross-org, or non-existent) — tenant + meeting isolation surfaces as not-found (FR-022). | no (a probe; the RBAC/`access.denied` path covers genuine cross-tenant attempts) |
| `409` | `MEDIA_SESSION_NOT_ACTIVE` | Opening breakouts when the parent room is not live (no `MediaSession`, or ended). | no |
| `409` | `MEETING_ENDED` / `MEETING_CANCELLED` | The parent meeting is terminal. | no |
| `409` | `BREAKOUT_ALREADY_OPEN` | Opening breakouts when a session is already `OPEN` (close it first). | no |
| `409` | `BREAKOUT_NOT_OPEN` | A control (create-room / assign / move / auto-assign / timer) issued when no breakout session is `OPEN`. | no |
| `409` | `BREAKOUT_TOO_FEW_ROOMS` | Opening with fewer than two rooms (FR-001). | no |
| `409` | `BREAKOUT_CLOSED` | A move/assign/auto-assign targeting a `CLOSED` room or session (the race, FR-009) — rejected (or redirected to main per policy) rather than orphaning the participant. | no |
| `409` | `BREAKOUT_NO_TIMER` | Extending the timer when none is set. | no |
| `422` | `VALIDATION_FAILED` | DTO validation (e.g. auto-assign with both/neither strategy, room name length, duration out of range) — the global `ValidationPipe`. | no |

## 403 vs 404 (default-deny + isolation)

- A **non-host** calling a host-only control gets `403 BREAKOUT_NOT_PERMITTED` and
  the attempt is **recorded** (`breakout.action_denied`) — the audit trail proves a
  manipulated client could not bypass server-side authorization (FR-004/SC-011).
- A token for a **different meeting/org** that addresses this meeting's breakouts
  gets `404 NOT_FOUND` (the breakouts are not visible — tenant + meeting isolation,
  FR-022). The data-access layer (the raw-client `org`-claim scoping + the
  `TENANT_OWNED_MODELS` tenant client) makes cross-org rows unreachable; a genuine
  cross-tenant *member* attempt is additionally caught by the RBAC guard's
  `access.denied` (the 001/002 convention).

## 409 transition semantics (Article XII)

Every state-changing breakout op is a **guarded compare-and-set** that returns a
typed `409` on an incompatible transition — never a silent coercion:
- open when already open → `409 BREAKOUT_ALREADY_OPEN`;
- move into a closed room → `409 BREAKOUT_CLOSED`;
- extend with no timer → `409 BREAKOUT_NO_TIMER`.
**Idempotent no-ops (not errors):** a duplicate return-all on an already-closed
session → `200` (no-op); moving a participant to the room they are already in →
`200` (same placement); the timer sweeper firing twice → the second tick affects 0
rows (R4).

## Audit linkage

Every trust-relevant action and **every denied attempt** is emitted through the
existing `AuditRecorder` (the recorded Article XIV exception inherited from 001) with
actor (or `SYSTEM`), target (meeting / breakout session / room / participant),
before/after where applicable (source→target room, old→new timer), timestamp, and
the `correlationId`. The catalog is `BREAKOUT_ACTIONS` in
`packages/shared/src/audit.ts` (added to the recorder's `KNOWN_ACTIONS` allowlist).
The append-only `BreakoutEvent` twin (same `correlationId`) feeds the 013 timeline.
Neither carries breakout **content** (media/chat bodies) — only ids, types, and
before/after room/timer values (FR-018/SC-012).
