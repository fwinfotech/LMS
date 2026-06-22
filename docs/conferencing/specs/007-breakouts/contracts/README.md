# Contracts — Breakout Rooms & Session Segmentation (007)

OpenAPI-first (Article XI): every HTTP endpoint below is a NestJS controller method
annotated with `@nestjs/swagger`; the contract is emitted to `apps/api/openapi.json`
and the typed client is regenerated into `packages/api-client` (`pnpm
--filter @repo/api-client generate`) and **committed**. Frontends consume
`@repo/api-client` **only** (Article XIX). The realtime surface (socket.io) is
outside the OpenAPI HTTP contract by nature; [breakout-realtime.md](./breakout-realtime.md)
**is** the contract for the push events (the 003/004/005/006 convention).

All HTTP surfaces are **public, token-verified in-handler** (the 004/005/006
pattern): the caller presents a feature-002 `meeting_host` (host) or `guest_session`
(participant) session token; the service resolves it to a principal and scopes by
the token's `org` claim. **Host-authorized** controls (create/open/close, assign,
move, return-all, auto-assign, set/extend timer) are **default-deny** for non-hosts —
a non-host attempt returns `403` and is **recorded** (`breakout.action_denied`). A
participant has **read** access to their own breakout state only.

| File | Surface |
|---|---|
| [breakout-lifecycle.md](./breakout-lifecycle.md) | Open breakouts (create+name rooms), read state, create a room, auto-assign, close (return-all). Host-authorized. |
| [breakout-membership.md](./breakout-membership.md) | Assign, move (incl. back to main), return-all, observer join/leave, read my placement. Host-authorized (except the participant's own read). |
| [breakout-timer.md](./breakout-timer.md) | Set / extend / clear the server-authoritative timer; end early. Host-authorized. |
| [breakout-realtime.md](./breakout-realtime.md) | The `/session` push events added for breakouts (push-only; membership-scoped). |
| [errors.md](./errors.md) | Typed error envelope + codes, incl. 403/409 semantics and audit linkage. |

## Conventions (shared with 004/005/006)

- **Base path**: `/session/:meetingId/breakouts…` (breakouts extend the 004
  session; the meeting is the scope). The controller lives in
  `apps/api/src/breakout/`.
- **Auth token placement** (the 004/006 split): **write** endpoints (POST/PUT/PATCH/
  DELETE — open/close, create-room, assign, move, auto-assign, observe, set/extend/
  clear timer) carry the 002 session token as a **`sessionToken` field in the request
  body** (the `@Body() dto.sessionToken` pattern — exactly feature 006's chat write
  DTOs); **read** endpoints (`GET …/breakouts`, `GET …/breakouts/me`) carry it as an
  **`Authorization: Bearer <session-token>`** header (the 004 room-read pattern,
  extracted in-handler). No new auth scheme; the breakout media credential reuses
  004's `MediaServerPort` token (returned/read via the placement endpoints, never
  stored server-side).
- **Correlation**: every request carries `x-correlation-id` (existing middleware);
  the id is stamped on the emitted `AuditEvent`, the `BreakoutEvent`, and the
  realtime delta (Article XIII).
- **Validation**: class-validator DTOs under the global `ValidationPipe`
  (`whitelist` + `forbidNonWhitelisted`); `@ApiProperty({ type })` is explicit
  (tsx/esbuild emit no decorator metadata — repo gotcha).
- **Idempotency** (Article XII): state-changing ops are guarded compare-and-set;
  an invalid transition is a typed `409` (never silently coerced); a duplicate
  return-all / a duplicate move to the current room is an idempotent no-op.
- **Media plane is separate**: the actual audio/video frames ride the SFU, not the
  API. `assign`/`move`/`observer-join` return the **target-room** `mediaToken` +
  `serverUrl`; the client leaves the source room and joins the target with it.
