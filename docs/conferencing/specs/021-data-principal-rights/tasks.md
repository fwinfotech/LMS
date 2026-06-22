# Tasks — 021 Data-Principal Rights-Request Portal

## Layer 0 — contracts & schema
- [ ] T001 Add RightsRequestType + RightsRequestStatus enums, DataPrincipalRightsRequest (incl. overdueFlaggedAt, dueAt, erasureExecutionId, @@map, indices incl. @@index([status,dueAt])) and append-only DataPrincipalRightsTransition (@@unique([requestId,toStatus]), @@map) to packages/database/prisma/schema.prisma.
- [ ] T002 `pnpm --filter @repo/database migrate:dev -- --name 021_data_principal_rights`; paste the DO/to_regclass append-only trigger block (reusing audit_append_only()) into the generated migration.sql TAIL and append the SAME block to migrations-extra/append_only.sql.
- [ ] T003 Add RIGHTS_REQUEST_ACTIONS + RightsRequestAction to packages/shared/src/audit.ts and extend the AuditEventInput.action union.
- [ ] T004 Spread ...RIGHTS_REQUEST_ACTIONS into KNOWN_ACTIONS in apps/api/src/audit/audit-recorder.service.ts.
- [ ] T005 Add RIGHTS_REQUEST_NOT_FOUND / _NOT_VERIFIED / _STATE_CONFLICT / _INVALID_SUBJECT to apps/api/src/common/error-codes.ts.
- [ ] T006 Add RIGHTS_REQUEST_OVERDUE_SWEEP_ENABLED + RIGHTS_REQUEST_SLA_DAYS to apps/api/src/config/env.ts (Zod + ApiEnv field + assignment).

## Layer 1 — ports & events
- [ ] T007 apps/api/src/rights/identity-verification.port.ts: interface + IDENTITY_VERIFICATION_PORT symbol + MockIdentityVerificationAdapter (auto-verify, MOCK_AUTO).
- [ ] T008 apps/api/src/audit/rights-request-events.ts: RightsRequestEvents.{received,identityVerified,fulfilled,rejected,overdue} (facts-only, ACCOUNT|SYSTEM actor).

## Layer 2 — DTOs
- [ ] T009 apps/api/src/rights/dto/rights-request.dto.ts: Create/VerifyIdentity/Fulfil/Reject/ListQuery DTOs + Detail/List/Transition response DTOs (class-validator + explicit @ApiProperty type:).

## Layer 3 — service
- [ ] T010 apps/api/src/rights/rights-request.service.ts: create (RECEIVED + dueAt + initial transition + audit), verifyIdentity (port → IDENTITY_VERIFIED, guarded), fulfil (ENFORCE IDENTITY_VERIFIED else 409; ERASURE→orchestrator.execute keyed by request id storing erasureExecutionId; others recorded; →FULFILLED), reject (→REJECTED). subjectKeyOf helper. P2002-tolerant transition inserts.

## Layer 4 — controller & sweeper & module
- [ ] T011 apps/api/src/rights/rights-request-admin.controller.ts: the 6 routes with @OrgScoped + consent:read/consent:manage.
- [ ] T012 apps/api/src/rights/rights-request-overdue.sweeper.ts: singleton @Cron (raw PRISMA, SKIP LOCKED, overdueFlaggedAt exactly-once, SYSTEM audit), directly-invokable markOverdueDue().
- [ ] T013 apps/api/src/rights/rights.module.ts; register DataPrincipalRightsModule in apps/api/src/app.module.ts.

## Layer 5 — tests (fresh org per test)
- [ ] T014 us1-rights-request-lifecycle.spec.ts (happy path per type).
- [ ] T015 no-fulfil-before-verify.spec.ts (NO-FULFIL-BEFORE-VERIFY).
- [ ] T016 rights-erasure-fulfilment.spec.ts (020 engine + idempotency).
- [ ] T017 rights-request-append-only.spec.ts (APPEND-ONLY DB refusal).
- [ ] T018 rights-request-tenant-isolation.spec.ts (TENANT-ISOLATED + Auditor read-only).
- [ ] T019 rights-request-overdue-sweeper.spec.ts (OVERDUE-EXACTLY-ONCE).
- [ ] T020 us-rights-audit-coverage.spec.ts (all actions known + PII-free).

## Layer 6 — contract regen & gate
- [ ] T021 `pnpm --filter @repo/api openapi:emit` then `pnpm --filter @repo/api-client generate` (commit schema.ts).
- [ ] T022 Gate: pnpm -r typecheck && lint && build && test.

## Follow-ups (descoped, not dropped)
- F1 Self-service data-principal submission surface (public/token path).
- F2 Automated WITHDRAWAL through a @Global consent-withdrawal seam (avoid the ConsentModule import cycle) + automated CORRECTION mutation.
- F3 ACCESS export-bundle generation (reuse accounts.service.export() shape).
- F4 apps/web / apps/admin / apps/mobile rights-request surfaces.
- F5 A real IdentityVerificationPort adapter (email-OTP / KYC) bound in place of the mock.