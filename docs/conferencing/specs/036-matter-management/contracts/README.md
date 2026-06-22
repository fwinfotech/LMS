# Contracts: Matter / Case Management (feature 036)

OpenAPI-first (Article XI): these endpoints are declared with `@nestjs/swagger` decorators in
`apps/api/src/matters`, emitted into `apps/api/openapi.json` via
`pnpm --filter @repo/api openapi:emit`, and consumed by the frontends ONLY through the
regenerated `@repo/api-client` (`pnpm --filter @repo/api-client generate`,
`packages/api-client/src/schema.ts` committed). This README is the human-readable per-feature
excerpt of that machine-readable contract; no frontend hand-writes request/response types.

All request bodies are class-validator DTOs (`apps/api/src/matters/dto/matter.dto.ts`) behind the
global `ValidationPipe` (`whitelist` + `forbidNonWhitelisted` + `transform`). Every property
carries an explicit `@ApiProperty({ type })` (the tsx/esbuild no-decorator-metadata gotcha). No
DTO ever projects a case party's name, a privileged body, recording content, or another org's
data — only ids / references / a gap-free exhibit number / a sha256 `contentHash` / business
labels.

## Surfaces

| File | Surface | Controller | Permission / gate |
|---|---|---|---|
| [matters.md](./matters.md) | Matter lifecycle + polymorphic links (US1) | `MattersController` (`/orgs/:orgId/matters`) | `matter:read` (GET) / `matter:manage` (mutate, privileged → MFA) |
| [exhibits.md](./exhibits.md) | Exhibit introduction (US2) | `ExhibitsController` (`/orgs/:orgId/matters/:id/exhibits`) | `matter:read` (list) / `matter:manage` (introduce) |
| [certifications.md](./certifications.md) | §65B recording certification (US3) | `CertificationsController` (`/orgs/:orgId/matters/:id/certifications`) | `matter:read` (list) / `matter:manage` (certify) |
| [legal-hold.md](./legal-hold.md) | Bulk legal-hold across a matter (US4) | `MatterLegalHoldsController` (`/orgs/:orgId/matters/:id/legal-hold`) | `matter:manage` |
| [errors.md](./errors.md) | Shared error envelope + 403/404/409 semantics | — | — |

## Cross-cutting conventions

- **Tenant isolation (Article VII).** Every route is `@OrgScoped` (`/orgs/:orgId/...`) over
  `TenantPrismaService`; a foreign `:orgId`/matter id / link target / source / recording →
  **404 NOT_FOUND** (cross-tenant indistinguishable from nonexistent). There is NO `@Public`
  plane — matters are staff-authored.
- **Default-deny + Auditor read-only (Article VI; FR-009).** `matter:read` =
  OWNER/ADMIN/AUDITOR; `matter:manage` = OWNER/ADMIN. A non-permitted actor → **403
  PERMISSION_DENIED** (recorded via the RBAC guard). The Auditor reads everything, mutates
  nothing. `matter:manage` is PRIVILEGED → an Owner/Admin without MFA → **403
  MFA_ENROLLMENT_REQUIRED**.
- **Idempotency / guarded transitions (Article XII).** `create` (on `caseNumber`) and `addLink`
  (on `(matter, linkType, target)`) converge on retry; `close` is a guarded `OPEN → CLOSED`
  (double-close → 409); `certify` is one-per-recording (re-certify → 409); `bulkPlace` is
  idempotent.
- **Append-only evidence (Article XVI).** `Exhibit` (`matter_exhibit`) +
  `RecordingCertification` (`recording_certification`) refuse direct DB `UPDATE`/`DELETE`
  (triggers) — the API only ever inserts them.
- **Audit (Article XIV).** Every trust-relevant action (`matter.created/.updated/.closed/
  .link_added/.link_removed`, `exhibit.introduced`, `certification.recording_certified`,
  `matter.legal_hold_bulk_placed`) emits through the 009 recorder IN the same transaction as the
  state change (no unaudited path); PII-free.
- **Correlation.** Each write records a `correlationId` flowing to logs + the audit event.
- **Pagination.** The matters list is cursor-paged (`cursor` + `limit`, capped at
  `MAX_PAGE_LIMIT`); links / exhibits / certifications return full ordered lists per matter.
