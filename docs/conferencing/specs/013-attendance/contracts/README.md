# Contracts: Attendance & Participation Tracking (feature 013)

OpenAPI-first (Article XI): these endpoints are declared with `@nestjs/swagger` decorators in
`apps/api/src/attendance`, emitted into `apps/api/openapi.json` via
`pnpm --filter @repo/api openapi:emit`, and consumed by the frontends ONLY through the
regenerated `@repo/api-client` (`pnpm --filter @repo/api-client generate`). No frontend
hand-writes request/response types.

All request bodies are class-validator DTOs behind the global `ValidationPipe`
(`whitelist` + `forbidNonWhitelisted`). No DTO ever projects a raw token, a secret, a content
body, or another org's data.

## Surfaces

| File | Surface | Auth | Permission / gate |
|---|---|---|---|
| [attendance-finalize.md](./attendance-finalize.md) | Finalize a session's attendance (derive + evaluate) | host session token OR `attendance:manage` | host own-scope / Owner/Admin |
| [attendance-report.md](./attendance-report.md) | Per-session + date-range report (read) + participant self-view | `attendance:read` (admin) / session token (self) | Owner/Admin/Auditor + Host own-scope; participant = own only |
| [attendance-override.md](./attendance-override.md) | Host-verified verdict override | `attendance:manage` | Owner/Admin + Host own-scope; Auditor denied |
| [exports.md](./exports.md) | CSV + server-rendered PDF export (audited) | `attendance:read` | Owner/Admin/Auditor + Host own-scope |
| [certificates.md](./certificates.md) | Issue / list / revoke certificates | `attendance:manage` (issue/revoke), `attendance:read` (list) | Owner/Admin + Host own-scope |
| [certificate-verify.md](./certificate-verify.md) | **Public** verify by token (valid / not-valid) | **none** (`@Public()`) | n/a (token-bounded) |
| [errors.md](./errors.md) | Shared error envelope + 403/404/409 semantics | — | — |

## Cross-cutting conventions

- **Tenant isolation**: admin routes are `@OrgScoped` (`/orgs/:orgId/...`) over
  `TenantPrismaService`; a foreign `:orgId`/id → **404**. Session/self routes resolve the org
  from the verified token; mismatch → **404**.
- **Default-deny**: a non-permitted actor → **403** `PERMISSION_DENIED`; the denial is recorded
  (`access.denied` via the RBAC guard, or `attendance.action_denied` for own-scope/state
  denials). Auditor is read-only on every surface.
- **Idempotency / invalid transitions** (Article XII): finalize / issue / export converge on
  retry; an invalid transition (e.g. revoke an already-revoked certificate is a no-op return;
  satisfying a BLOCKED 011 step) → **409** / **403** explicitly, never coerced.
- **Audit**: finalize / override / issue / revoke / export each emit through the 009 recorder;
  session-scoped events target `MediaSession` so they appear on the 009 timeline.
- **Correlation**: every request carries `x-correlation-id` (or one is generated) flowing to
  logs + the audit event.
- **Accessibility/i18n**: not an API concern, but every viewer-/participant-facing string the
  UI renders from these payloads has en + hi keys; status fields are explicit enums (never
  color-only).
