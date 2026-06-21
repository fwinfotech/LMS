# Phase 0 Research: Data-Principal Rights-Request Portal (021)

The key design decisions actually taken for the shipped feature, each with the rationale and the alternative rejected. Drawn from [plan.md](./plan.md) and the merged code under `apps/api/src/rights`. No `NEEDS CLARIFICATION` remains.

Conventions reused from the scaffold (so we do not rediscover them):

- **Sibling-not-extension:** a trust-relevant lifecycle gets its own module (the 012/020 precedent) — `RightsModule` is a SIBLING of `ConsentModule`/`ErasureModule`, not an extension of either.
- **Port + mock adapter for live infra:** any external dependency (here: identity proofing) hides behind a DI-token port with a deterministic mock default (the 008/015/016 precedent).
- **Server-authoritative idempotent scheduling:** `@Cron` sweepers gated on an env flag, `FOR UPDATE SKIP LOCKED`, exactly-once via a guard column, directly-invokable for tests; `ScheduleModule` omitted under `NODE_ENV=test` (Article X).
- **Audit through the one store:** typed `*-events.ts` constructors + a `*_ACTIONS` registry in `@repo/shared/src/audit.ts`, spread into `AuditRecorder.KNOWN_ACTIONS` (or every emit throws "Unknown audit action"); secrets/PII structurally excluded.
- **RBAC default-deny:** global `AuthGuard` → `PermissionsGuard` (`@RequirePermission` against `ROLE_PERMISSIONS`, `@OrgScoped` binds `:orgId`); a non-`@Public` route with no permission metadata is 403; a foreign org/id is 404.

---

## R1 — Reuse the existing module stack; build a SIBLING module, do NOT extend ConsentModule

**Decision.** `RightsModule` is a brand-new owned module (`apps/api/src/rights`) that imports only the always-safe stack — `AuthModule`, `RbacModule`, `AuditModule` — and OWNS the rights-request lifecycle. It does NOT import or extend `ConsentModule`. It reuses the **012 consent permission set** (`consent:read` for reads, `consent:manage` for writes) rather than minting a new permission.

**Rationale.** Rights requests are a consent/DPDP-adjacent admin capability; reusing `consent:read`/`consent:manage` means no RBAC-matrix change, and the Auditor-read-only invariant is inherited for free (`consent:read` is non-mutating, `consent:manage` is mutating + MFA-gated). Keeping the module a sibling avoids any import dependency on `ConsentModule` (cycle risk) while still living in the same compliance domain.

**Alternative rejected.** Extending `ConsentModule` or adding a `rights:*` permission family — rejected: it would couple two lifecycles, risk an import cycle, and expand the RBAC matrix for no authorization benefit (the same Owner/Admin/Auditor split already exists in `consent:*`).

---

## R2 — Inject the @Global ErasureOrchestratorService directly to break the cycle

**Decision.** An ERASURE fulfilment runs the **shipped Feature-020 engine** by injecting `ErasureOrchestratorService` straight into `RightsRequestService`'s constructor — with **no `import { ErasureModule }`** in `rights.module.ts`. This works because `ErasureModule` is registered `@Global`, so its exported provider is resolvable everywhere without an import edge.

**Rationale.** The dependency graph stays acyclic: nothing imports `rights`, and `rights` imports only the auth/rbac/audit stack. Driving the real 020 orchestrator (rather than re-implementing erasure) means an ERASURE right reaches the actual DPDP s.12 executor — pseudonymizing the subject, retaining append-only audit/consent as pseudonymous refs. The orchestrator is called keyed by the **rights-request id** so it is idempotent on `(organizationId, requestId)`.

**Alternative rejected.** Importing `ErasureModule` into `RightsModule` — rejected: creates an import edge into the global erasure domain unnecessarily and risks a cycle as the compliance modules grow. Re-implementing erasure inside `rights` — rejected: duplicates the 020 executor and would drift from the single DPDP-erasure source of truth.

---

## R3 — IdentityVerificationPort + mock auto-verify adapter (NO live IDV)

**Decision.** A new owned port `IdentityVerificationPort` (`apps/api/src/rights/identity-verification.port.ts`) with a DI token `IDENTITY_VERIFICATION_PORT` gates fulfilment. The MVP binding is `MockIdentityVerificationAdapter`, which deterministically auto-verifies every request and returns `{ verified: true, method: 'MOCK_AUTO' }` — NO live identity-proofing call, NO PII leaving the process. The port input carries only `organizationId`, `requestId`, `subjectType`, `subjectKey`, the masked `subjectContactHint`, and `correlationId`; the result is `{ verified, method }` (a PII-free method tag).

**Rationale.** The standing live-infra-behind-mock decision: a real IDV provider (email-OTP / KYC) is an operational swap that rebinds the symbol behind the UNCHANGED port, with no change to the rights lifecycle. The deterministic mock makes the lifecycle tests reproducible. The method tag (`MOCK_AUTO`) is what gets recorded on the row and in the audit event — never the underlying verification artifacts.

**Alternative rejected.** Hard-coding `verified = true` inline in the service — rejected: it leaves no seam for a real verifier and makes "verification" untestable as a swappable boundary. A live IDV adapter now — rejected by the standing mock/no-live decision.

---

## R4 — NO-FULFIL-BEFORE-VERIFY as a hard default-deny gate

**Decision.** `fulfil()` first loads the request; if `status !== 'IDENTITY_VERIFIED'` (and not already `FULFILLED`) it throws `409 RIGHTS_REQUEST_NOT_VERIFIED` **before** any side effect — making NO erasure call and writing NO `FULFILLED` transition. Only an `IDENTITY_VERIFIED` row proceeds to the (guarded) flip and, for ERASURE, the orchestrator call.

**Rationale.** DPDP s.13 requires a right be acted on only once the principal's identity is established. Placing the gate first (a fail-closed default-deny, Article XII) means the dangerous side effect (erasure of a real subject) can never fire on an unverified request — proven by `no-fulfil-before-verify.spec.ts` asserting the 409, no `ErasureExecution`, the un-erased account, no FULFILLED transition, and no `rights_request.fulfilled` audit event.

**Alternative rejected.** Verifying status after starting the erasure, or relying on the orchestrator to refuse — rejected (Article XVII: gate before any business logic; the erasure side effect must never be reachable from an unverified state).

---

## R5 — Idempotency on every transition (guarded flips + a natural-key ledger)

**Decision.** Two layers make every transition idempotent:
1. **Guarded flips:** each lifecycle change is an `updateMany` with a `where` that includes the expected *current* status (`status: 'RECEIVED'` for verify, `status: 'IDENTITY_VERIFIED'` for fulfil, `status: { in: ['RECEIVED','IDENTITY_VERIFIED'] }` for reject). If `count !== 1` (already moved / raced) the call returns the current row — an idempotent no-op.
2. **Ledger natural key:** the transition table's `@@unique([requestId, toStatus])` means a duplicate transition insert raises `P2002`, which `recordTransition` swallows as a no-op.
   For ERASURE, the 020 orchestrator keyed by `(organizationId, requestId)` replays idempotently (one `ErasureExecution`, the same `executionId`).

**Rationale.** A re-verify / re-fulfil / re-reject must be safe (Article XII) — admins retry, and the overdue sweeper runs on overlapping ticks. Combining the guarded flip (state machine safety) with the natural-key ledger (write safety) makes "exactly one transition per target status" a structural guarantee — proven by the lifecycle and erasure-fulfilment specs (`fulfilledTransitions === 1`, `executionCount === 1`).

**Alternative rejected.** A read-then-write without the `where`-status guard — rejected: races could double-flip / double-record. Tracking idempotency only in app code — rejected: the DB `@@unique` is the durable backstop.

---

## R6 — Server-authoritative SLA + an exactly-once overdue sweeper (never auto-acting)

**Decision.** On intake the server sets `dueAt = createdAt + RIGHTS_REQUEST_SLA_DAYS` (env, default 30) — the client cannot set it. `RightsRequestOverdueSweeper` is a **singleton** injecting the **raw global `PrismaClient`** (not `TenantPrismaService`) so it sweeps across orgs. Each minute (when `RIGHTS_REQUEST_OVERDUE_SWEEP_ENABLED`) it claims non-terminal, past-due, not-yet-flagged rows with `SELECT … FOR UPDATE SKIP LOCKED` in bounded batches, then for each does a GUARDED `updateMany` setting `overdueFlaggedAt` (the exactly-once primitive) + a `rights_request.overdue` SYSTEM audit event stamped with the row's own `organizationId`. It NEVER auto-fulfils or auto-rejects. Exposes `markOverdueDue()` for direct test invocation.

**Rationale.** Article X: scheduling is server-authoritative, idempotent, bucketed by `dueAt`, missed-tick-safe. Overdue is a compliance *signal*, not an action — so the sweeper only flags + audits. The raw-client + per-row `organizationId` stamping is the cross-org sweeper precedent (008 recording-retention). The guarded flag + `SKIP LOCKED` give the exactly-once guarantee even under overlapping ticks — proven by `rights-request-overdue-sweeper.spec.ts` (FLAGGED-ONCE, NEVER-TERMINAL).

**Alternative rejected.** A request-scoped sweeper through `TenantPrismaService` — rejected: it cannot sweep across orgs and there is no request scope on a cron. Auto-rejecting overdue requests — rejected: the platform never makes the compliance decision for the org.

---

## R7 — Request-scope discipline + tenant isolation

**Decision.** The admin plane (`RightsRequestAdminController` → `RightsRequestService`) is REQUEST-scoped and reads/writes exclusively through `TenantPrismaService`, which auto-filters every query to the actor's resolved org and supplies `organizationId` on writes. A foreign `:orgId`/`:id` returns `404 RIGHTS_REQUEST_NOT_FOUND` (indistinguishable from nonexistent). The only non-request-scoped path is the singleton sweeper (R6), which uses the raw client deliberately and scopes each write/audit by the row's stored org.

**Rationale.** Article VII: tenant scoping lives at the data-access layer, not in ad-hoc filters. The request-scoped tenant client is the established mechanism (the consent-admin controller it mirrors); the 404-not-403 response prevents cross-org existence disclosure — proven by `rights-request-tenant-isolation.spec.ts`.

**Alternative rejected.** Manual `where: { organizationId }` on every query in the service — rejected: error-prone and easy to forget; the request-scoped tenant client makes isolation the default. Returning 403 for a foreign id — rejected: leaks existence across tenants.

---

## R8 — PII-free audit through the unchanged AuditRecorder

**Decision.** Five typed constructors in `apps/api/src/audit/rights-request-events.ts` (`received`, `identityVerified`, `fulfilled`, `rejected`, `overdue`) emit through the existing `AuditRecorder` (the live 009 hash-chained store). The `RIGHTS_REQUEST_ACTIONS` registry in `@repo/shared/src/audit.ts` is spread into `AuditRecorder.KNOWN_ACTIONS`. Every payload carries facts only — `requestType`, the pseudonymous `subjectKey`, `status`, the verification `method`, the PII-free `rejectionReason`, the `erasureExecutionId` — and the constructor parameter shapes structurally EXCLUDE names/emails/contact. The actor is `ACCOUNT` (the acting Admin) for the four lifecycle events and `SYSTEM` for `overdue`.

**Rationale.** Article XIV + the spec's PII-free requirement (FR-007/SC-006): every trust-relevant state change goes to the one hash-chained log with no secret/PII in the trail; the typed constructors make leaking PII a compile error rather than a runtime risk. Registering the actions in `KNOWN_ACTIONS` is mandatory or each emit throws — proven by the lifecycle/sweeper specs asserting one event per transition and the payload contains neither the display name nor the email.

**Alternative rejected.** A separate rights-audit table — rejected: no parallel audit store; 009 owns integrity. Free-form payload objects assembled at the call site — rejected: too easy to slip in a name/email; the typed constructor enforces the minimal shape.

---

## R9 — Encryption-at-rest / secrets posture

**Decision.** This feature stores **no secrets** — there is no API key, signing secret, or token to protect. The only subject identifiers persisted are the pseudonymous `subjectKey` and the masked `subjectContactHint`; the verification result is a non-secret method tag. Consequently there is no `*_ENC_KEY`, no `secretHash`, and no new pino redaction path.

**Rationale.** Data minimization (Article IV/XIII): the safest secret is the one you never store. Because raw PII is never persisted and verification artifacts never leave the IDV adapter, the request + ledger can be retained as a compliance record even after the subject is erased (FR-010) with no residual sensitive data.

**Alternative rejected.** Persisting the contact detail or the verification evidence for "audit completeness" — rejected: it would create PII at rest that the erasure engine would then have to scrub, defeating the survives-its-own-erasure invariant.
