# Contracts — Versioned Legal Agreements & Trust Center (026)

**OpenAPI-first** (Article XI). Every endpoint below is implemented in NestJS with `class-validator` DTOs + `@nestjs/swagger` decorators; the OpenAPI 3.1 document is emitted to `apps/api/openapi.json` and the typed client regenerated into `packages/api-client` (`pnpm --filter @repo/api-client generate`). The UI consumes **`@repo/api-client` only** (Article XIX). **The machine-readable contract is the emitted `apps/api/openapi.json` / `packages/api-client/src/schema.ts`** — this README is the human-readable per-feature excerpt, read from the real controllers + DTOs.

Source files: [legal-agreement-admin.controller.ts](../../../apps/api/src/legal-agreements/legal-agreement-admin.controller.ts), [legal-agreements-public.controller.ts](../../../apps/api/src/legal-agreements/legal-agreements-public.controller.ts), [dto/legal-agreement.dto.ts](../../../apps/api/src/legal-agreements/dto/legal-agreement.dto.ts), [dto/legal-agreement-evidence.dto.ts](../../../apps/api/src/legal-agreements/dto/legal-agreement-evidence.dto.ts).

## Surfaces

| File | Surface |
| --- | --- |
| [admin-agreements.md](./admin-agreements.md) | Author / list / get / version / retire / accept agreements (`legal:manage` + `legal:read`) |
| [evidence.md](./evidence.md) | Acceptance evidence: list + export CSV/JSON (`legal:read`, Auditor-permitted) |
| [trust-center.md](./trust-center.md) | The `@Public` Trust-Center content surface (no auth, currently-effective only) |

## Conventions

- **Admin base path:** org-scoped under `/orgs/{orgId}/legal-agreements/…` with `@OrgScoped()` + `@RequirePermission('legal:read' | 'legal:manage')`. The `PermissionsGuard` binds `{orgId}` to the actor's ACTIVE membership; a foreign org id → **404 LEGAL_AGREEMENT_NOT_FOUND** (indistinguishable from nonexistent — Article VII). Tenant-owned reads/writes go through `TenantPrismaService`.
- **Public base path:** `/trust-center/{orgId}/agreements` with `@Public()` — no auth. It uses the raw global `PrismaClient` scoped EXPLICITLY by the path `:orgId` (a public route has no actor/membership, so it must NOT touch the request-scoped tenant client).
- **Validation:** global `ValidationPipe` (whitelist + forbidNonWhitelisted + transform). A bad body/param → **400 VALIDATION_FAILED** (or a specific code below).
- **Idempotency (Article X/XII):** create requires version 1; publish requires a strictly-greater version; retire is a no-op when already RETIRED; a duplicate `(org, key)` is a caught P2002 → 409.
- **Append-only (Article VIII):** `legal_agreement_acceptance` is DB-immutable (the 009 `BEFORE UPDATE/DELETE` trigger) — there is no API mutating surface; a change is a new record.
- **Audit (Article XIV):** every author / version / retire / accept emits a `legal.*` event through the unchanged 009 `AuditRecorder`, hash-chained, attributed, with a **PII-free** payload (never the signatory name/title or the agreement body).

## Permissions used / added

| Permission | Roles | Mutating? | Privileged (MFA)? |
| --- | --- | --- | --- |
| `legal:read` (NEW) | Owner, Admin, Auditor | No (never in `MUTATING_PERMISSIONS` — Auditor read-only invariant) | No |
| `legal:manage` (NEW) | Owner, Admin | Yes | Yes (in `PRIVILEGED_PERMISSIONS` — MFA-gated) |

## Error codes

| Code | HTTP | Meaning |
| --- | --- | --- |
| `LEGAL_AGREEMENT_VERSION_CONFLICT` (NEW) | 409 | Non-monotonic version (initial != 1, or publish <= latest), a duplicate `(org, key)`, or accept with no currently-effective version |
| `LEGAL_AGREEMENT_NOT_FOUND` (NEW) | 404 | Unknown agreement id, or a foreign org's agreement (tenant isolation) |
| `PERMISSION_DENIED` | 403 | Caller lacks `legal:read` / `legal:manage` |
| `MFA_ENROLLMENT_REQUIRED` | 403 | An Admin/Owner without MFA invoked a `legal:manage` route |
| `VALIDATION_FAILED` | 400 | A bad body/param under the global ValidationPipe |

## Audit actions ([`LEGAL_AGREEMENT_ACTIONS`](../../../packages/shared/src/audit.ts))

`legal.agreement_published` · `legal.version_published` · `legal.agreement_retired` · `legal.accepted` — typed PII-free constructors in [audit/legal-agreement-events.ts](../../../apps/api/src/audit/legal-agreement-events.ts).
