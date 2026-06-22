# Contracts: Chat & Message History (feature 006)

OpenAPI 3.1 is the single source of truth (Article XI). These files specify the
**chat-control** HTTP surface (NestJS controllers with `@nestjs/swagger` →
`apps/api/openapi.json` → `@repo/api-client`) and the **real-time** chat surface
(socket.io, documented here because socket.io is outside the OpenAPI HTTP
contract — the 003/004/005 convention). Frontends consume `@repo/api-client` only
(Article XIX).

Chat **extends feature 004's `/session` surface** — the participant/host chat
endpoints are added to a new `apps/api/src/chat/` module (a sibling of
`MediaModule`) under the existing `/session` path base, and the realtime chat
events are added to the existing `/session` socket.io gateway (a second gateway is
not introduced — see [research.md](../research.md) R1/R7). Public participant/host
surfaces are `@Public()` with the feature-002 `guest_session` / `meeting_host`
token verified **in-handler** (the 004/005 pattern, never `@OrgScoped`); the
**compliance export** is the staff/admin surface — `@OrgScoped` +
`@RequirePermission('chat:export')`.

## Files

| File | Surface |
|---|---|
| [chat-messages.md](./chat-messages.md) | Post a room message; post an announcement; send a private message; read authoritative chat history (room/announcement/my-private). (US1, US2, US3, US5) |
| [chat-control.md](./chat-control.md) | Host chat-control: set announce/private policy, pin/unpin a message; moderation delete; read chat-control state + canned/compliance set. (US2, US4, US7) |
| [chat-export.md](./chat-export.md) | Compliance export of a session's chat (RBAC-gated, recorded, evidence-pack). (US8) |
| [chat-realtime.md](./chat-realtime.md) | The `/session` socket.io push events added for chat (push-only). (US1–US7) |
| [errors.md](./errors.md) | Typed error codes incl. 403 (default-deny) / 409 (invalid transition) semantics. |

## Conventions (inherited from 001–005)

- **Error envelope** (global filter): `{ statusCode, code, message, correlationId, details }`.
  Clients branch on `code`, never `message`.
- **Tokens**: public chat surfaces take the same `guest_session` / `meeting_host`
  session token used to mint the 004 media credential — in the request body
  (`sessionToken`) for writes, or `Authorization: Bearer <token>` for the history
  read (matching `GET /session/:meetingId/room` and the 005 share-state read).
- **Path base**: `/session/...` (the 004 base) for public participant/host chat
  surfaces; `/orgs/:orgId/session/...` for the `@OrgScoped` compliance export.
- **No DTO accepts the caller's own identity** — the actor (author/moderator) is
  resolved from the token. A private send names its **recipient(s)** by participant
  id; a moderation delete names the **target message** id; the host acts on others
  because the host is authorized to.
- **Idempotency / 409**: every state-changing chat action is a guarded
  compare-and-set; an incompatible transition returns a typed `409` and makes no
  change (Article XII). A re-delete of a tombstoned message is an idempotent no-op.
  Host override / LWW on room-level pin/policy.
- **Audit vs history**: every **trust-relevant** action (announcement + denied,
  private send + denied, policy change, pin/unpin, delete + denied, retention
  delete, export + denied) is recorded through the existing `AuditRecorder`
  (Article XIV) under the new `chat.*` catalog. An **ordinary room message being
  posted is NOT an audit event** — ordinary messages are *history* (subject to
  retention), not audit (FR-027, the 004 audit-vs-operational split).
- **Server-authoritative + history fallback**: a message is authoritative only
  once persisted server-side; the socket is a fast path; history is always
  retrievable over REST (FR-002). Clients never own chat-history truth.
- **Tenant isolation**: a meeting/session in another org — or a HOST/auditor
  addressing another org's session — is `NOT_FOUND` (indistinguishable). A
  non-party requesting a private conversation gets only their own party rows.
