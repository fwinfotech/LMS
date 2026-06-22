# Tasks: Versioned Legal Agreements & Trust Center (026)

## Phase 1 — Shared contracts (packages/shared)
- [ ] T001 Add `LEGAL_AGREEMENT_ACTIONS` (`legal.agreement_published`/`legal.version_published`/`legal.agreement_retired`/`legal.accepted`) + `LegalAgreementAction` type to `packages/shared/src/audit.ts` (PII-free block comment); add `| LegalAgreementAction` to the `AuditEventInput.action` union.
- [ ] T002 Add `legal:read` + `legal:manage` to `PERMISSIONS` in `packages/shared/src/rbac.ts`; add both to OWNER + ADMIN, `legal:read` to AUDITOR; add `legal:manage` to MUTATING_PERMISSIONS + PRIVILEGED_PERMISSIONS.
- [ ] T003 Update `packages/shared/src/rbac.test.ts`: add the two EXPECTED_MATRIX rows + a `describe('Legal-agreement permissions (feature 026)')` block (mirror the consent block). Run `pnpm --filter @repo/shared test`.

## Phase 2 — Database (packages/database)
- [ ] T004 Append enums + 3 models (`LegalAgreement`, `LegalAgreementVersion`, `LegalAgreementAcceptance` with `@@map("legal_agreement_acceptance")`) to `schema.prisma`; add 3 Organization back-relations.
- [ ] T005 Append a feature-026 to_regclass DO-block (legal_agreement_acceptance no_update/no_delete reusing `audit_append_only()`) to the END of `migrations-extra/append_only.sql`.
- [ ] T006 `pnpm --filter @repo/database migrate:dev -- --name 026_legal_agreements`; PASTE the T005 DO-block into the generated `migration.sql` tail. Verify generate compiles.

## Phase 3 — Audit constructors (apps/api)
- [ ] T007 Create `apps/api/src/audit/legal-agreement-events.ts` (typed PII-free constructors, mirror consent-events.ts).
- [ ] T008 Spread `...LEGAL_AGREEMENT_ACTIONS` into `KNOWN_ACTIONS` in `apps/api/src/audit/audit-recorder.service.ts` (+ import).

## Phase 4 — DTOs + error codes (apps/api)
- [ ] T009 Create `dto/legal-agreement.dto.ts` + `dto/legal-agreement-evidence.dto.ts` + `legal-agreement-export.ts` (explicit @ApiProperty types; mirror consent DTOs + consent-export.ts).
- [ ] T010 Add LEGAL_AGREEMENT_VERSION_CONFLICT (409) + LEGAL_AGREEMENT_NOT_FOUND (404) to `apps/api/src/common/error-codes.ts`.

## Phase 5 — Services + controllers (apps/api)
- [ ] T011 Create `legal-agreement-admin.service.ts` (REQUEST-scoped: TenantPrismaService + @Inject(PRISMA) + AuditRecorder) — create/list/get/publishVersion/retire/accept/acceptances/acceptancesForExport; currently-effective-version selection; P2002→409. Mirror consent-admin.service.ts.
- [ ] T012 Create `legal-agreement-admin.controller.ts` (@OrgScoped + @RequirePermission legal:read/legal:manage; actorOf helper).
- [ ] T013 Create `legal-agreements-public.controller.ts` (@Public; org from :orgId path via raw PRISMA — NOT TenantPrismaService).
- [ ] T014 Create `legal-agreements.module.ts` (imports AuthModule/RbacModule/AuditModule; declares the service + 2 controllers); register in `app.module.ts`.

## Phase 6 — Contract + tests
- [ ] T015 `pnpm --filter @repo/api openapi:emit` then `pnpm --filter @repo/api-client generate`.
- [ ] T016 us1-legal-agreement-author-version.spec.ts (MONOTONIC-VERSION).
- [ ] T017 us2-legal-agreement-accept.spec.ts (APPEND-ONLY + NO-ACCEPT-WITHOUT-EFFECTIVE-VERSION + VERSION-GATED).
- [ ] T018 legal-agreement-immutability.spec.ts (raw UPDATE/DELETE refused).
- [ ] T019 legal-agreement-tenant-isolation.spec.ts (TENANT-ISOLATED 404).
- [ ] T020 legal-agreement-admin-authz.spec.ts (read/manage matrix + MFA gate).
- [ ] T021 legal-agreement-trust-center.spec.ts (@Public effective-only).
- [ ] T022 legal-agreement-audit-coverage.spec.ts (PII-free legal.* coverage).

## Phase 7 — Gate
- [ ] T023 `pnpm -r typecheck && pnpm -r lint && pnpm -r test && pnpm -r build` green.

## Follow-ups (tracked, descoped from this slice)
- [ ] F1 Web/admin UI: agreement editor + public Trust-Center page (consume the generated client).
- [ ] F2 Join-time / action-time enforcement gate keyed on org acceptance standing.
- [ ] F3 Cross-org platform-default agreement library (seeded TOS/Privacy/DPA).