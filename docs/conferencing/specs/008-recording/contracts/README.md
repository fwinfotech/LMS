# Contracts: Recording & Playback (feature 008)

OpenAPI 3.1 is the single source of truth (Article XI). These files specify the
**recording control** HTTP surface and the **recording access** HTTP surface (NestJS
controllers with `@nestjs/swagger` → `apps/api/openapi.json` → `@repo/api-client`) and
the **real-time** indicator surface (socket.io, documented here because socket.io is
outside the OpenAPI HTTP contract — the 003–007 convention). Frontends consume
`@repo/api-client` only (Article XIX); the media plane (the recorded media itself) is
produced by the SFU egress, and the **signed media download** is a direct browser GET to
a capability URL (a presigned-style URL, not an API-typed call).

Recording is a **new `apps/api/src/recording/` module** — a 004 **sibling** (like
`apps/api/src/chat/` and `apps/api/src/breakout/`). It reuses 004's `/session` gateway
(via the exported `SessionRealtimePort`) for the indicator broadcast and 004's
`MediaServerPort` (extended with an egress sub-capability) to produce the recording.
Public participant/host surfaces are `@Public()` with the feature-002
`guest_session` / `meeting_host` token verified **in-handler** (the 004 pattern, never
`@OrgScoped`); the admin recording-library/access-log read is `@OrgScoped` +
`@RequirePermission`.

## Files

| File | Surface |
|---|---|
| [recording-session.md](./recording-session.md) | Host start/stop recording; participant recording-state read. (US1, US2, US7) — `/session/...` |
| [recording-access.md](./recording-access.md) | Issue a signed access URL; the signed media-serving GET the URL points at; the admin recording library + per-recording access-log read; integrity verify. (US3, US4, US6) — `/recordings/...` + `/orgs/:orgId/recordings/...` |
| [recording-realtime.md](./recording-realtime.md) | The one `/session` socket.io push event added for the recording indicator (push-only). |
| [errors.md](./errors.md) | Typed error codes incl. 403 (default-deny) / 409 (invalid transition) semantics. |

## Conventions (inherited from 001–007)

- **Error envelope** (global filter): `{ statusCode, code, message, correlationId, details }`.
  Clients branch on `code`, never `message` (Article XI).
- **Tokens**: public recording surfaces take the same `guest_session` / `meeting_host`
  session token used to mint the 004 media credential — in the request body
  (`sessionToken`) for writes, or `Authorization: Bearer <token>` for reads (matching
  `GET /session/:meetingId/room`). The **signed access URL** is a separate short-lived
  HS256 capability token (the 002 join-link / 004 credential pattern, existing
  `TokenService` key) carried as a query param on the media-serving GET.
- **Path base**: `/session/...` (the 004 base) for the public host/participant recording
  control; `/recordings/...` for the public access-URL issuance + the signed media serve;
  `/orgs/:orgId/recordings/...` for the `@OrgScoped` admin library/access-log read.
- **No DTO accepts an actor id for self-action** — the caller's identity is resolved from
  the token. The host start/stop targets the room (resolved from the token's host
  signal); access issuance targets a recording id; the host is authorized to act.
- **Idempotency / 409**: every state-changing recording action is a guarded
  compare-and-set; an incompatible transition returns a typed `409` and makes no change
  (Article XII). A duplicate stop is an idempotent no-op.
- **Default-deny + audit**: record-start/stop and recording-access are authorized at the
  **control plane** (not the UI); every trust-relevant action AND every denial is
  recorded through the existing `AuditRecorder` (Article XIV) under the `recording.*`
  catalog. Access (issuance + each use) is **always audited** (no per-viewer telemetry
  analogue — research C6).
- **Tenant isolation**: a recording/session/meeting in another org — or a HOST/admin
  addressing another org's recording — is `NOT_FOUND` (indistinguishable). The storage
  key is org-namespaced and the signed URL carries + re-verifies the org claim.
- **Consent gate**: a start consults the `ConsentGatePort` (012 seam); the safe default
  is *notice-shown/allowed*. A *not-satisfied* verdict blocks the start (`403
  CONSENT_NOT_SATISFIED`) with no capture and is recorded.
- **No new runtime dependency**; the signed URL is `jose` (existing), the `contentHash`
  is built-in `crypto`, the object store is the `ObjectStoragePort` (filesystem-fallback
  default).
