# Contracts: Audio/Video Session Experience (feature 004)

OpenAPI-first (Article XI): every HTTP endpoint below is a NestJS controller with
`@nestjs/swagger` decorators; the OpenAPI 3.1 document is emitted by
`pnpm --filter @repo/api openapi:emit` and the typed client is regenerated and
committed via `pnpm --filter @repo/api-client generate`. Frontends consume
`@repo/api-client` only (Article XIX). The real-time `/session` socket.io gateway
is push-only and is **not** part of the OpenAPI HTTP contract by nature; its event
catalog is documented in [session-realtime.md](./session-realtime.md) and is the
contract for that channel (the same approach feature 003 used for `/lobby`).

These contracts describe **shapes and semantics**, not implementation. DTO field
types reflect class-validator DTOs with explicit `@ApiProperty({ type })` (repo
gotcha: tsx/esbuild emit no decorator metadata).

## Surfaces

| File | Surface | Auth model |
|---|---|---|
| [media-access.md](./media-access.md) | Mint a short-lived role-scoped media credential (admission-gated). | PUBLIC; verifies the 002/003 session token in-handler (`guest_session` / `meeting_host`). |
| [session-room.md](./session-room.md) | Room state + roster, connect confirmation, self-state changes, host-authoritative mode change, leave. | PUBLIC token-verified (participant/host); plus an `@OrgScoped` member observation read. |
| [session-realtime.md](./session-realtime.md) | `/session` socket.io push events (control-state deltas). | Handshake token auth; push-only (no mutations). |
| [errors.md](./errors.md) | Typed error codes incl. 403/409 semantics. | — |

## Cross-cutting

- **Correlation id**: every request honors `x-correlation-id` (existing
  middleware); responses echo it; it flows into audit + logs (Article XIII).
- **Default-deny**: any unauthorized media or mode action returns 403 and is
  recorded; an invalid lifecycle transition returns 409 (Article XII).
- **Tenant isolation**: every query is scoped to the verified token's org / the
  guard-resolved org; foreign ids are unreachable (Article VII).
- **No media content** crosses these contracts — they are pure control plane.
  The media itself flows browser↔SFU directly (LiveKit), never through the API.
- **Token never returned in logs**: the minted LiveKit token is in the response
  body only and is redacted from logs (Article XIII).

## Route prefix

All HTTP routes are under `/session` (controller base), e.g.
`POST /session/media-token`. The socket.io namespace is `/session`.
