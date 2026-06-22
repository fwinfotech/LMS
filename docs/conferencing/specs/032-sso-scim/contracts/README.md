# Contracts — Enterprise SSO + SCIM (032)

**OpenAPI-first** (Article XI). The admin config endpoints are implemented in NestJS with `class-validator` DTOs + `@nestjs/swagger` decorators and emitted to `apps/api/openapi.json` → the typed client `packages/api-client/src/schema.ts` (`pnpm --filter @repo/api-client generate`). The machine-readable contract is that emitted document; this README is the human-readable per-feature excerpt read from the real controllers + DTOs under `apps/api/src/sso/`.

The SCIM 2.0 surface (`ScimController`) is `@ApiExcludeController()` — it is an EXTERNAL IdP/HR consumer, not a first-party client, so it is deliberately omitted from the OpenAPI document; the **SCIM RFCs (7643/7644)** are its contract. The SSO login callback is `@Public` and documented below.

## Surfaces

| File | Surface |
| --- | --- |
| [sso-config.md](./sso-config.md) | `@OrgScoped` admin config: connections (create/list/get/update/disable), group→role mappings (set/delete), SCIM-token issuance (Owner/Admin, MFA-gated; Auditor read-only) |
| [sso-login.md](./sso-login.md) | `@Public` JIT login `/auth/sso/callback` (verify assertion → provision → the `/auth/signin` contract) |
| [scim.md](./scim.md) | `@Public` SCIM 2.0 `/scim/v2/Users` (per-connection bearer, idempotent provisioning, immediate-revoke deprovision) |

## Conventions

- **Admin config (owned):** org-scoped under `/orgs/{orgId}/sso/connections/…` with `@OrgScoped()` + `@RequirePermission('integration:read' | 'integration:manage')` — REUSED from feature 019 (zero new permission). The `PermissionsGuard` binds `{orgId}` to the actor's ACTIVE membership; a foreign org id → **404 NOT_FOUND** (Article VII). Writes go through `TenantPrismaService`.
- **JIT login + SCIM (`@Public`):** authenticated by a verifiable credential of the SENDER (an HMAC-signed assertion via the `IdentityProviderPort`; a per-connection bearer for SCIM) + Zod validation BEFORE any logic (Article XVII). The org is resolved from a STORED ref (the connection's `boundDomain` / `scimKeyId`), never client-asserted. Both use the RAW `@Inject(PRISMA)` client (NOT `TenantPrismaService` — the request-scope trap on a public route).
- **Validation:** admin DTOs under the global `ValidationPipe` (whitelist + forbidNonWhitelisted + transform) → **400 VALIDATION_FAILED** on a bad body. External SCIM/assertion bodies use **Zod** (`scim.dto.ts`) → a feature-specific 400 (`SCIM_VALIDATION_FAILED` / `SSO_VALIDATION_FAILED`).
- **Idempotency (Article XII):** SCIM provisioning is idempotent on `ScimUser (ssoConnectionId, externalId)`; group mappings are idempotent on `(ssoConnectionId, idpGroup)`.
- **Audit (Article XIV):** every connection/mapping/SCIM-token write, every JIT login (succeeded/denied), every SCIM provision/update/deprovision/rejection emits through the unchanged `AuditRecorder` **in the same transaction** — no unaudited path, no secret/PII in the record (ids / mapped role / sha256 `assertionDigest` only).
- **Secret handling (Article XIII):** the SCIM bearer is argon2id-hashed (`scimSecretHash`), shown **once** at issue; `idpConfig` is non-secret metadata (issuer + a verification-key reference). Never logged, never audited.

## Permissions used (REUSED — no new permission)

| Permission | Roles | Mutating? | Privileged (MFA)? |
| --- | --- | --- | --- |
| `integration:read` (reused from 019) | Owner, Admin, Auditor | No (Auditor read-only invariant) | No |
| `integration:manage` (reused from 019) | Owner, Admin | Yes | Yes (MFA-gated) |

A JIT-provisioned principal gets NO new permission — it resolves a normal `Membership` at the mapped role and inherits that role's permissions. The SCIM surface has no RBAC permission; it authenticates by the per-connection bearer.

## Error codes (feature-specific)

| Code | HTTP | Where | Meaning |
| --- | --- | --- | --- |
| `SSO_DOMAIN_ALREADY_BOUND` | 409 | config | A second ENABLED connection on the same `boundDomain` (the partial unique index; P2002) |
| `VALIDATION_FAILED` | 400 | config | A bad DTO body, incl. a `defaultRole`/`mappedRole` of OWNER (rejected) |
| `NOT_FOUND` | 404 | config | A foreign/unknown connection id (tenant guard) |
| `SSO_VALIDATION_FAILED` | 400 | login | The `/auth/sso/callback` body failed Zod validation |
| `SSO_LOGIN_DENIED` | 401 | login | Assertion unverified / domain mismatch / domain not allowed / single-active-org conflict / no ENABLED connection / account erased (no account side-effect) |
| `SCIM_UNAUTHORIZED` | 401 | scim | Bad/missing bearer, non-ENABLED connection, or SCIM provisioning disabled |
| `SCIM_VALIDATION_FAILED` | 400 | scim | A SCIM User/PATCH payload failed Zod validation (or missing externalId/email) |
| `SCIM_USER_NOT_FOUND` | 404 | scim | A SCIM user id not in the bearer's connection scope (tenant isolation) |

Existing reused: `PERMISSION_DENIED` (403, via the guard's `access.denied`).
