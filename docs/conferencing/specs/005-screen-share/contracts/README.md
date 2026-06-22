# Contracts: Screen Sharing & Visual Collaboration (feature 005)

OpenAPI 3.1 is the single source of truth (Article XI). These files specify the
**share-control** HTTP surface (NestJS controllers with `@nestjs/swagger` →
`apps/api/openapi.json` → `@repo/api-client`) and the **real-time** share surface
(socket.io, documented here because socket.io is outside the OpenAPI HTTP
contract — the 003/004 convention). Frontends consume `@repo/api-client` only
(Article XIX); the media plane (screen capture + share-track publish) is the
LiveKit SDK, not an API client.

All share-control endpoints **extend feature 004's `/session` surface** — they are
added to the existing `apps/api/src/media/` module (this feature extends 004).
Public participant/host surfaces are `@Public()` with the feature-002
`guest_session` / `meeting_host` token verified **in-handler** (the 004 pattern,
never `@OrgScoped`); the staff observation read is `@OrgScoped` +
`@RequirePermission('session:read')`.

## Files

| File | Surface |
|---|---|
| [screen-share-session.md](./screen-share-session.md) | Start/stop a share, set the presenter spotlight, read the authoritative share state. (US1, US4, US6) |
| [screen-share-permission.md](./screen-share-permission.md) | Host permission control (grant/revoke/general policy); request-to-share (request/cancel) + host grant/deny. (US2, US3) |
| [screen-share-realtime.md](./screen-share-realtime.md) | The four `/session` socket.io push events added for share (push-only). |
| [errors.md](./errors.md) | Typed error codes incl. 403 (default-deny) / 409 (invalid transition) semantics. |

## Conventions (inherited from 001–004)

- **Error envelope** (global filter): `{ statusCode, code, message, correlationId, details }`.
  Clients branch on `code`, never `message`.
- **Tokens**: public share surfaces take the same `guest_session` /
  `meeting_host` session token used to mint the 004 media credential — in the
  request body (`sessionToken`) for writes, or `Authorization: Bearer <token>` for
  the share-state read (matching `GET /session/:meetingId/room`).
- **Path base**: `/session/...` (the 004 base) for public participant/host
  surfaces; `/orgs/:orgId/session/...` for the `@OrgScoped` staff read.
- **No DTO accepts a `participantId` for self-control** — the caller's identity is
  resolved from the token. Host actions targeting another participant take that
  participant's **id** explicitly (the host is authorized to act on others).
- **Idempotency / 409**: every state-changing share action is a guarded
  compare-and-set; an incompatible transition returns a typed `409` and makes no
  change (Article XII). Host override always wins.
- **Audit**: every trust-relevant action is recorded through the existing
  `AuditRecorder` (Article XIV) under the `screen_share.*` catalog; per-viewer pin
  is **not** an endpoint and is **not** audited (it is client-only).
- **Tenant isolation**: a meeting/session in another org — or a HOST addressing
  another host's meeting on the staff read — is `NOT_FOUND` (indistinguishable).
