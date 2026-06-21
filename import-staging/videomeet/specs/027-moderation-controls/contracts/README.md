# Contracts — In-Meeting Moderation Controls (027)

**OpenAPI-first** (Article XI). Every endpoint below is implemented in NestJS with `class-validator` DTOs + `@nestjs/swagger` decorators; the OpenAPI 3.1 document is emitted to `apps/api/openapi.json` and the typed client regenerated into `packages/api-client/src/schema.ts` (`pnpm --filter @repo/api-client generate`). The frontends consume **`@repo/api-client` only** (Article XIX). This README is the human-readable per-feature excerpt; the machine-readable contract is the emitted document.

All routes carry the `session` OpenAPI tag.

## Surfaces

| File | Surface | Controller |
| --- | --- | --- |
| [moderation.md](./moderation.md) | Force-mute / unmute / eject (US1) — `@Public`, host/assistant only | `ModerationController` |
| [hand-raise.md](./hand-raise.md) | Hand-raise queue: raise / read / decide / lower (US2) — `@Public` | `HandRaiseController` |
| [abuse-reports.md](./abuse-reports.md) | File a report (`@Public`) + staff review (`@OrgScoped`, US3) | `AbuseReportController`, `AbuseReportAdminController` |

## Conventions

- **Participant/host surfaces** (`/session/...`) are `@Public()`. The host/participant `guest_session` or `meeting_host` JWT is verified IN-HANDLER by the service (`ModerationService.resolvePrincipal` → `TokenService`) and carried in the request body field `sessionToken` (the queue GET carries it as `Authorization: Bearer <token>`). There is NO member session and NO `@OrgScoped` on these routes (the 004/005 split). Reads/writes are scoped by the token's `org` claim through the RAW `PrismaClient`.
- **Default-deny (FR-001):** a moderation action (force-mute/unmute/eject, queue read, decide) requires a host token OR an ACTIVE `ASSISTANT` membership on the caller's account; any other caller → **403 `MODERATION_NOT_PERMITTED`** and a recorded `moderation.action_denied`. The hand-raise queue is soft-denied (a non-moderator reads an empty queue).
- **Staff abuse-review surface** (`/orgs/{orgId}/abuse-reports...`) is `@OrgScoped()` + `@RequirePermission('session:moderate')` with a member session Bearer + `TenantPrismaService`. A foreign `:orgId`/`:reportId` → **404 `NOT_FOUND`** (Article VII). Owner/Admin are org-wide; a HOST is own-scope (own meetings' reports only).
- **Validation:** global `ValidationPipe` (whitelist + forbidNonWhitelisted + transform). A bad body/param → **400 `VALIDATION_FAILED`**. Wire enums mirror the Prisma enums.
- **Audit (Article XIV):** every trust-relevant transition emits a `moderation.*` event via the 009 `AuditRecorder`. PII-free — the abuse-report free-text `note` is NEVER in any audit payload (omitted structurally from the typed builders, FR-006).
- **Realtime:** force-mute → `participantState`; eject → `participantLeft`; raise → staff-only `handRaised`; decide/lower → whole-room `handLowered`; report → staff-only `abuseReported` (no note). All behind `SESSION_REALTIME_PORT`.
- **Media effect:** the SFU mute/disconnect is best-effort behind `MODERATION_MEDIA_PORT` (default `MockModerationMediaAdapter`, no live SFU) — the control plane commits regardless (FR-007).

## Permissions used / added

| Permission | Roles | Mutating? | Privileged (MFA)? |
| --- | --- | --- | --- |
| `session:moderate` (granted in 027) | Owner, Admin (org-wide); Host (own-scope) | Yes (in `MUTATING_PERMISSIONS` — a review transition mutates state) | No (Host holds it own-scope, the `attendance:manage` precedent) |

The AUDITOR does NOT hold `session:moderate` (the Auditor read-only invariant holds — review mutates state). The `@Public` participant/host surfaces require NO permission (they self-authorize via the session token + the default-deny host/assistant check). `packages/shared/src/rbac.test.ts` `EXPECTED_MATRIX` + `MUTATING_PERMISSIONS` were updated when the permission was granted.

## Error codes

Reused from `apps/api/src/common/error-codes.ts` plus the feature's codes:

| Code | HTTP | Meaning |
| --- | --- | --- |
| `MODERATION_NOT_PERMITTED` | 403 | A non-host/non-assistant attempted a moderation action (default-deny, FR-001); or a non-raiser tried to lower a hand |
| `FORCE_MUTED` | 409 | A self-unmute was attempted while a host force-mute is in effect (FR-002) — surfaced on the 004 self-update route |
| `ROOM_LOCKED` | 409 | An ejected (non-live) identity re-arriving a locked room is refused (FR-003) — surfaced on the 003 lobby arrival route |
| `HAND_ALREADY_RAISED` | 409 | A duplicate live raise while one is `RAISED` (FR-004; the partial unique index) |
| `HAND_NOT_RAISED` | 409 | A decide/lower on an already-decided/lowered hand (per-row CAS) |
| `NOT_CONNECTED` | 409 | A non-connected identity attempted to raise a hand |
| `NOT_FOUND` | 404 | Unknown/foreign meeting, session, participant, hand-raise, or report (tenant/session-scoped) |
| `INVALID_TOKEN` | 403 | The presented session token is not a valid `guest_session`/`meeting_host` token |
| `VALIDATION_FAILED` | 400 | A bad request body/param (global `ValidationPipe`) |
| `PERMISSION_DENIED` | 403 | A member without `session:moderate` hit the staff review surface |
