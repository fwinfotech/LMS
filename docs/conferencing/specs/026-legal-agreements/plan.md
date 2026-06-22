# Implementation Plan: Versioned Legal Agreements & Trust Center (026)

## Technical context

- **Stack**: NestJS 11 ESM (`apps/api`); Prisma 7.8 (`packages/database`); shared types/rbac/audit (`packages/shared`); Vitest integration harness (`apps/api/test`).
- **Reuse-vs-new decision**: a NEW module `apps/api/src/legal-agreements`, a SIBLING of `consent` (feature 012) — it OWNS org-level legal agreements, extends no consumer, and introduces no dependency cycle (imports only AuthModule/RbacModule/AuditModule). The schema + service + controller mirror the consent versioning + append-only pattern 1:1. The feature-001 `TermsAcceptance` (account-signup terms) and feature-012 consent are UNTOUCHED.
- **Pattern source-of-truth files**: `apps/api/src/consent/consent-admin.service.ts`, `consent-admin.controller.ts`, `consent.module.ts`, `dto/consent-policy.dto.ts`, `dto/consent-evidence.dto.ts`, `apps/api/src/audit/consent-events.ts`, `apps/api/src/branding/branding-public.controller.ts` (the @Public content surface), `packages/database/prisma/migrations-extra/append_only.sql` (the consent_record block, append_only.sql:48-63).

## Constitution check

- **Article IV (compliance posture first)**: versioned agreements + immutable, version-pinned acceptance trail = the DPDP/procurement baseline. PASS.
- **Article VI / I (default-deny authorization)**: `legal:manage` is Owner/Admin-only + MFA-gated (PRIVILEGED_PERMISSIONS); `legal:read` is Owner/Admin/Auditor; everything else denied. PASS.
- **Article VII (tenant isolation)**: every row carries organizationId; admin plane via the REQUEST-scoped, auto-org-scoped TenantPrismaService; foreign org → 404. PASS.
- **Article VIII (append-only consent/agreement records)**: `legal_agreement_acceptance` is DB-append-only via the 009 trigger; a change is a new record. PASS.
- **Article XIV (tamper-evident audit)**: new LEGAL_AGREEMENT_ACTIONS emitted through the unchanged hash-chained recorder; payloads PII-free (no signatory name/title/body). PASS.
- **Article II (niche-aware, accessible, localized)**: bodies are i18n keys + optional per-locale overrides; Trust Center returns localizable content. PASS.
- **Article XI / XIX (contract-first / generated client)**: OpenAPI emitted; UI (descoped follow-up) consumes the generated client only. PASS.
- **Article X (server-authoritative, idempotent)**: acceptance/publish/retire are synchronous, idempotent (append-only; @@unique→P2002→409; retire no-op). No scheduler needed. PASS.

## Architecture

- **Schema** (`schema.prisma`, appended at tail): enums `LegalAgreementType` (TOS|PRIVACY|DPA|OTHER), `LegalAgreementStatus` (ACTIVE|RETIRED); models `LegalAgreement` (@@unique([organizationId,key])), `LegalAgreementVersion` (@@unique([agreementId,version])), `LegalAgreementAcceptance` (@@map("legal_agreement_acceptance") so the 009 trigger binds). Three additive Organization back-relations.
- **Append-only enforcement**: a new feature-026 DO-block at the END of `migrations-extra/append_only.sql` (to_regclass guard reusing `audit_append_only()`), pasted into the generated migration.sql tail (the 012/020 precedent).
- **Admin plane**: `LegalAgreementAdminService` (REQUEST-scoped via TenantPrismaService + raw @Inject(PRISMA) + AuditRecorder) — create/list/get/publishVersion/retire/accept/acceptances/acceptancesForExport, a 1:1 mirror of ConsentAdminService. `LegalAgreementAdminController` (@OrgScoped + @RequirePermission).
- **Public plane**: `LegalAgreementsPublicController` (@Public) — resolves org from the `:orgId` path via raw PRISMA (NOT TenantPrismaService — the request-scope trap); returns currently-effective published agreements.
- **Audit**: `audit/legal-agreement-events.ts` typed constructors; `LEGAL_AGREEMENT_ACTIONS` added to shared union + KNOWN_ACTIONS.
- **RBAC**: `legal:read`/`legal:manage` added to PERMISSIONS + role sets + MUTATING/PRIVILEGED + the matrix test.

## Request-scope & cycle analysis

- **Trap**: a @Public route has no actor/membership, so the public controller MUST NOT inject the REQUEST-scoped TenantPrismaService — it uses raw PRISMA + the path orgId (branding-public.controller.ts precedent). The admin service is correctly REQUEST-scoped (it depends on TenantPrismaService, the ConsentAdminService precedent) and is only reached on @OrgScoped routes.
- **Cycle**: none — the module imports only AuthModule/RbacModule/AuditModule (all leaf/global). It is consumed by no feature.

## Test strategy

Integration specs (fresh org per test, no global truncate): US1 author/version, US2 accept + APPEND-ONLY + VERSION-GATED, immutability (raw UPDATE/DELETE refused), tenant isolation (404), admin authz matrix, Trust-Center public read, audit coverage. Plus the shared `rbac.test.ts` matrix rows + describe block. Gate: `pnpm -r typecheck && lint && test && build`; `openapi:emit` + `api-client generate` after controllers/DTOs land.

## Descoped follow-ups (named, not dropped)
1. Web/admin UI surfaces (agreement editor + Trust-Center page) — separate feature; backend contract is ready.
2. A join-time / action-time enforcement gate keyed on org acceptance — a later feature (today acceptance is recorded, not enforced as a precondition).
3. A cross-org platform-default agreement library (seeded TOS/Privacy/DPA templates) — later.