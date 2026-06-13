# Contracts — Admin Console (014)

**OpenAPI-first** (Article XI). Every endpoint below is implemented in NestJS with
`class-validator` DTOs + `@nestjs/swagger` decorators; the OpenAPI 3.1 document is
emitted to `apps/api/openapi.json` and the typed client regenerated into
`packages/api-client` (`pnpm --filter @repo/api-client generate`). `apps/admin`
consumes **`@repo/api-client` only** (Article XIX) and mocks HTTP from the contract
via MSW (Article XX).

## Conventions

- **Base path**: all routes are **org-scoped** under `/orgs/:orgId/...` and carry
  `@OrgScoped()` + `@RequirePermission(...)`. The `PermissionsGuard` binds `:orgId`
  to the actor's ACTIVE membership; a foreign org id surfaces as **404 NOT_FOUND**
  (indistinguishable from nonexistent — tenant isolation, Article VII). Tenant-owned
  reads/writes go through `TenantPrismaService` (the data-access-layer boundary).
- **Auth**: Bearer access token (feature 001). Missing/invalid → **401**.
- **Validation**: global `ValidationPipe` (whitelist + forbidNonWhitelisted). A bad
  body/param → **400 VALIDATION_FAILED** (or a specific code below).
- **Audit**: every config **write** emits through the 009 `AuditRecorder` **in the
  same transaction** (no unaudited path, FR-028); a write whose audit fails rolls back.
- **Redaction**: diagnostics reuse the **009 SUPPORT redaction profile**
  (`?view=support` semantics) — content stripped at serialization, default-deny.

## Permissions used / added

| Permission | Holders | Kind | Used by |
|---|---|---|---|
| `org:settings:read` *(existing)* | Owner, Admin, Host, Assistant, Auditor | read | dashboard, org-defaults GET, retention GET |
| `org:settings:update` *(existing; mutating + privileged + MFA-gated)* | Owner, Admin | write | org-defaults PUT |
| `audit:read` *(existing)* | Owner, Admin, Auditor | read | (underlying-data permission, not a 014 route gate) the 009 audit-explorer data the dashboard `recentActivity` and the diagnostics timeline **compose** — its redaction profile is respected; the **route gates** are `org:settings:read` (dashboard) and `diagnostics:read` (diagnostics), see below |
| **`retention:read`** *(new, read)* | Owner, Admin, Auditor | read | retention GET, legal-hold list |
| **`retention:manage`** *(new, mutating + privileged + MFA-gated)* | Owner, Admin | write | retention PUT |
| **`legalhold:manage`** *(new, mutating + privileged + MFA-gated)* | Owner, Admin | write | legal-hold place/lift |
| **`diagnostics:read`** *(new, read)* | Owner, Admin, Auditor | read | support diagnostics |
| **`compliance:read`** *(new, read)* | Owner, Admin, Auditor | read | health score, checklist |

The new mutating permissions are added to `MUTATING_PERMISSIONS` and
`PRIVILEGED_PERMISSIONS` in `packages/shared/src/rbac.ts`; they are **not** granted
to AUDITOR, so the Auditor-read-only matrix test automatically covers them (Article
VI, SC-012). The new read permissions are **never** in `MUTATING_PERMISSIONS`.

## Error codes (this feature)

See [errors.md](./errors.md). Summary: `400 VALIDATION_FAILED`,
`400 RETENTION_OUT_OF_BOUNDS`, `403 PERMISSION_DENIED`,
`403 MFA_ENROLLMENT_REQUIRED` (privileged writes), `404 NOT_FOUND` (foreign/unknown
org or scope), `409 LEGAL_HOLD_CONFLICT` (lift a non-active / place semantics).

## Endpoint index

| Contract | Routes |
|---|---|
| [org-defaults.md](./org-defaults.md) | `GET`/`PUT /orgs/:orgId/admin/meeting-defaults` |
| [retention.md](./retention.md) | `GET /orgs/:orgId/admin/retention`, `PUT /orgs/:orgId/admin/retention/:dataClass` |
| [legal-holds.md](./legal-holds.md) | `GET`/`POST /orgs/:orgId/admin/legal-holds`, `POST /orgs/:orgId/admin/legal-holds/:id/lift` |
| [diagnostics.md](./diagnostics.md) | `GET /orgs/:orgId/admin/diagnostics/health`, `GET /orgs/:orgId/admin/diagnostics/sessions/:sessionRef/timeline` |
| [dashboard.md](./dashboard.md) | `GET /orgs/:orgId/admin/dashboard`, `GET /orgs/:orgId/admin/compliance` |

## Deliberately absent

- No cross-tenant / platform-operator routes (org-scoped only, spec C7).
- No `POST/PATCH/DELETE` that an Auditor could call to change a setting (the Auditor
  holds only read permissions; writes require the mutating permissions it lacks).
- No write route on diagnostics (read-only, FR-016).
- No billing/branding routes (seamed to 015/017 — present in the SPA structure,
  populated when those features land).
