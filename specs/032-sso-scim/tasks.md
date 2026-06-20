# Tasks: 032-sso-scim

Order: shared/audit + schema first (additive, unblocks everything), then pure logic, then services, then controllers, then wiring + tests. `[P]` = parallelizable.

## Phase 1 — Shared + schema (additive, no behavior)
- T001 Add `SSO_SCIM_ACTIONS` (12 sso.*/scim.* strings) + `type SsoScimAction` to `packages/shared/src/audit.ts`; add `| SsoScimAction` to `AuditEventInput.action`. [P]
- T002 Re-export `SSO_SCIM_ACTIONS` + `type SsoScimAction` in `packages/shared/src/index.ts` (first audit block). [P]
- T003 Spread `...SSO_SCIM_ACTIONS` into `KNOWN_ACTIONS` in `apps/api/src/audit/audit-recorder.service.ts`.
- T004 Add `SsoConnection`, `SsoGroupRoleMapping`, `ScimUser` models + `SsoProtocol`/`SsoConnectionStatus` enums + Organization back-relations to `schema.prisma`. Migrate: `prisma migrate dev --create-only --name 032_sso_scim`, add the partial-unique-on-ENABLED `boundDomain` index (+ any append-only DO block if SsoLoginEvent kept) to migration.sql, then `prisma migrate dev`.
- T005 Add `SCIM_PROVISIONING_ENABLED` (default false) + `SSO_ASSERTION_MAX_SKEW_SEC` to `apps/api/src/config/env.ts` (+ ApiEnv accessor + loadApiEnv map). Reuse `INTEGRATION_SIGNING_ENC_KEY` for idpMetadata-at-rest.

## Phase 2 — Pure logic + port (unit-tested, no DI)
- T006 `apps/api/src/sso/identity-provider.port.ts` — interface + `IDENTITY_PROVIDER_PORT` Symbol + `VerifiedAssertion` type. [P]
- T007 `apps/api/src/sso/role-mapper.ts` — pure `mapGroupsToRole` (highest matched, clamp to ceiling, never OWNER, unmapped→default) + `role-mapper.spec.ts`. [P]
- T008 `apps/api/src/sso/mock-saml-oidc.adapter.ts` — deterministic HMAC-over-canonical-JSON verify; null on mismatch/stale. [P]
- T009 `apps/api/src/audit/sso-scim-events.ts` — typed PII-free sso.*/scim.* constructors (the integration-events.ts mirror). [P]

## Phase 3 — Services
- T010 `sso-connections.service.ts` — CRUD + SCIM-token mint (mintSecret/hashSecret reuse), in-tx audit, domain-uniqueness 409.
- T011 `group-mapping.service.ts` — set/list/delete mappings, reject OWNER, idempotent (P2002), audited.
- T012 `scim-auth.service.ts` — resolve connection from SCIM bearer (verifySecret), default-deny non-ENABLED/bad token, audit scim.request_rejected.
- T013 `sso-login.service.ts` — the JIT control-plane transaction (resolve-by-domain → verifyAssertion → mapGroupsToRole → re-validate domain + single-active-org → upsert Account → create/refresh Membership → createSession + signAccessToken), audited.
- T014 `scim-provisioning.service.ts` — provision (idempotent) + deprovision (membership REVOKED + revokeAllForAccount in one tx), audited.

## Phase 4 — Controllers + DTOs
- T015 `dto/sso.dto.ts` (class-validator, explicit @ApiProperty type) + `dto/scim.dto.ts` (Zod). [P]
- T016 `sso-connections.controller.ts` — `@OrgScoped` + `integration:read`/`integration:manage` (the credentials.controller.ts mirror).
- T017 `sso-login.controller.ts` — `@Public` `/auth/sso/callback` + `/auth/sso/discover` (RAW PRISMA).
- T018 `scim.controller.ts` — `@Public` `/scim/v2/*` via ScimAuthService (RAW PRISMA, Zod, SCIM status codes).

## Phase 5 — Wiring + tests
- T019 `sso.module.ts` (port→mock binding, services, controllers); register in `app.module.ts`.
- T020 Regen contract: `pnpm --filter @repo/api openapi:emit` + `pnpm --filter @repo/api-client generate` (controllers/DTOs changed).
- T021 `apps/api/test/sso-scim.e2e.spec.ts` — the invariant suite (mapped-role exactness; no-broadening default-floor; SCIM deprovision kills membership+session immediately; tenant isolation; domain binding; idempotency; audit PII-free).
- T022 Gate: `pnpm -r typecheck && pnpm -r lint && pnpm -r test && pnpm -r build`.