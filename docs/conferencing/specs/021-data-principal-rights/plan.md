# Plan — 021 Data-Principal Rights-Request Portal

## Constitution check
- Article VII (tenant isolation): every row carries organizationId; the controller path uses request-scoped TenantPrismaService; the singleton sweeper scopes by organizationId on the raw client. PASS.
- Article X (server-authoritative idempotent scheduling): dueAt is server-set; the overdue sweeper is @Cron-gated on an env flag, directly-invokable, FOR UPDATE SKIP LOCKED, exactly-once via an overdueFlaggedAt guard. PASS.
- Article XII (idempotency): transitions guarded by @@unique([requestId, toStatus]); erasure idempotent on (organizationId, requestId). PASS.
- Article XIV (audit + PII-free): every state change emits a typed rights_request.* event through the unchanged AuditRecorder (009 hash chain); payloads carry ids/facts/method/reason only. The transition ledger is append-only at the DB level. PASS.
- Article XI/XIX (frozen contracts, generated client only): IdentityVerificationPort is a new owned interface (adapter+mock standing decision); the ErasureOrchestrator/RETENTION_ERASURE_PORT contracts are reused UNCHANGED; frontends would consume @repo/api-client only. PASS.
- Article VI (RBAC default-deny + Auditor read-only): reuses consent:read / consent:manage — no matrix change, Auditor stays read-only. PASS.

## Architecture
- New module apps/api/src/rights (DataPrincipalRightsModule): a 012/020 SIBLING that OWNS the rights-request lifecycle. Imports auth/rbac/audit/database; injects the @Global ErasureModule's ErasureOrchestratorService directly (no import — @Global). Acyclic: nothing imports rights; rights imports only the always-safe stack.
- RightsRequestAdminController mirrors consent-admin.controller.ts exactly (@Controller('orgs/:orgId'), @OrgScoped, @RequirePermission, actorOf(req)).
- RightsRequestService (request-scoped via TenantPrismaService) owns create/verifyIdentity/fulfil/reject; dispatches ERASURE to ErasureOrchestratorService.execute keyed by the request id.
- IdentityVerificationPort + MockIdentityVerificationAdapter (auto-verify) — the live-infra-behind-mock standing decision; extensible to a real verifier by rebinding the symbol.
- RightsRequestOverdueSweeper (singleton, raw PRISMA) — the recording/webhook sweeper precedent.
- rights-request-events.ts typed constructors mirror consent-events.ts.

## Data model
- DataPrincipalRightsRequest (mutable lifecycle row) + DataPrincipalRightsTransition (append-only ledger). Enums RightsRequestType {ACCESS,CORRECTION,ERASURE,WITHDRAWAL}, RightsRequestStatus {RECEIVED,IDENTITY_VERIFIED,FULFILLED,REJECTED}. overdueFlaggedAt for exactly-once overdue. @@map snake_case (DB triggers need it). Append-only trigger on the transition table reuses audit_append_only().

## Audit
- 5 new actions in RIGHTS_REQUEST_ACTIONS (packages/shared/src/audit.ts), added to the AuditEventInput union AND to KNOWN_ACTIONS in audit-recorder.service.ts (or every emission throws at runtime).

## Test strategy
- Integration (fresh org per test via createHarness/createOrgWithOwner): lifecycle happy path per type; NO-FULFIL-BEFORE-VERIFY; erasure idempotency (app.get(ErasureOrchestratorService) cross-check); append-only DB refusal; tenant isolation + RBAC (Auditor read-only); overdue sweeper exactly-once; audit coverage + PII-free.
- Sweeper invoked directly (Article X) — no @Cron wait; ScheduleModule disabled under NODE_ENV=test.

## Gate
- pnpm -r typecheck && lint && build && test; pnpm --filter @repo/api openapi:emit before test (new controller/DTOs); pnpm --filter @repo/api-client generate to refresh the committed schema.ts; prisma migrate dev --name 021_data_principal_rights then paste the append-only block into the migration tail + migrations-extra/append_only.sql.