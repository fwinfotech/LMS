# Requirements Checklist: Data-Principal Rights-Request Portal (021)

**Purpose**: Reverse-documentation traceability — map every FR / SC / safety invariant in [spec.md](../spec.md) to its SHIPPED status and the real test that proves it.
**Created**: 2026-06-21 (reverse-documented)
**Feature**: [spec.md](../spec.md) · [plan.md](../plan.md) · [contracts/](../contracts/README.md)
**Status**: all items **DONE / shipped** (features 020–041 are merged to `main`).

## Content Quality

- [x] No implementation details leak into the spec (behavior-only; the port/audit/erasure-engine nouns are owned/consumed seam references)
- [x] Focused on user value and business needs (the four DPDP rights, admin lifecycle, SLA evidence)
- [x] All mandatory sections completed (User stories, FRs, SCs, safety invariants, out-of-scope)

## Functional requirements → shipped + proof

| FR | Shipped behavior (where) | Status | Proof (test file · loud invariant) |
| --- | --- | --- | --- |
| **FR-001** request carries requestType / subjectType+id / derived `subjectKey` / optional masked contact hint / PII-free reason | `CreateRightsRequestDto` + `subjectKeyOf()` in `rights-request.service.ts` | ✅ DONE | `us1-rights-request-lifecycle.spec.ts` (`subjectKey === 'acct:<id>'`) |
| **FR-002** server-set `dueAt = createdAt + SLA_DAYS`, status RECEIVED, initial transition written | `create()` (`dueAt`, status, `recordTransition('RECEIVED')`) | ✅ DONE | `us1-rights-request-lifecycle.spec.ts` (status RECEIVED, `dueAt` string, RECEIVED transition `fromStatus: null`) |
| **FR-003** fulfilment DEFAULT-DENIED unless `IDENTITY_VERIFIED`, else 409 RIGHTS_REQUEST_NOT_VERIFIED | `fulfil()` gate before any side effect | ✅ DONE | `no-fulfil-before-verify.spec.ts` (**NO-FULFIL-BEFORE-VERIFY**) |
| **FR-004** identity verification routes through `IdentityVerificationPort` (mock auto-verify); method recorded | `verifyIdentity()` → `IDENTITY_VERIFICATION_PORT`; `identityVerificationMethod` | ✅ DONE | `us1-rights-request-lifecycle.spec.ts` (`identityVerificationMethod === 'MOCK_AUTO'`) |
| **FR-005** ERASURE fulfilment runs the 020 `ErasureOrchestratorService` keyed by request id; `executionId` stored; re-fulfil replays | `fulfil()` ERASURE branch → `erasure.execute(... requestId ...)` | ✅ DONE | `rights-erasure-fulfilment.spec.ts` (**ERASURE-RUNS / IDEMPOTENT-REPLAY**) |
| **FR-006** transitions idempotent (re-verify/fulfil/reject no-op) + append-only | guarded `updateMany` flips + `@@unique([requestId,toStatus])` (P2002-swallowed) | ✅ DONE | `us1-rights-request-lifecycle.spec.ts` (**IDEMPOTENT** — one FULFILLED transition) |
| **FR-007** every transition emits a PII-free `rights_request.*` audit event | `RightsRequestEvents.*` via `AuditRecorder` | ✅ DONE | `us1-rights-request-lifecycle.spec.ts` (**AUDITED**, payload omits name + email) |
| **FR-008** overdue sweeper flags open past-due requests exactly once with a SYSTEM event; never auto-acts | `RightsRequestOverdueSweeper.markOverdueDue()` (SKIP LOCKED, `overdueFlaggedAt` guard) | ✅ DONE | `rights-request-overdue-sweeper.spec.ts` (**FLAGGED-ONCE / NEVER-TERMINAL**) |
| **FR-009** all admin routes tenant-scoped + default-deny: `consent:read` reads, `consent:manage` writes; foreign org/id → 404 | `RightsRequestAdminController` `@OrgScoped` + `@RequirePermission`; `TenantPrismaService` | ✅ DONE | `rights-request-tenant-isolation.spec.ts` (**TENANT-ISOLATED + RBAC**) |
| **FR-010** request row + ledger survive an ERASURE of their own subject (hold only pseudonymous `subjectKey`) | no raw PII persisted on the row/ledger | ✅ DONE | `rights-erasure-fulfilment.spec.ts` (subject account pseudonymized; request + ledger remain) |

## Success criteria → shipped + proof

| SC | Outcome | Status | Proof |
| --- | --- | --- | --- |
| **SC-001** fulfil before verify refused (409) + no erasure execution | ✅ DONE | `no-fulfil-before-verify.spec.ts` (409, `ErasureExecution` null, account not erased, no FULFILLED transition, no fulfilled audit) |
| **SC-002** ERASURE fulfilment → exactly one execution keyed by request id; re-fulfil → no second execution | ✅ DONE | `rights-erasure-fulfilment.spec.ts` (`executionCount === 1`, same `erasureExecutionId`) |
| **SC-003** transition ledger UPDATE/DELETE-refused at the DB level | ✅ DONE | `rights-request-append-only.spec.ts` (**APPEND-ONLY-LEDGER** — raw update/delete reject) |
| **SC-004** foreign org/id → 404; Auditor can list but not verify/fulfil/reject | ✅ DONE | `rights-request-tenant-isolation.spec.ts` (404 + Auditor 403 on writes, 200 on list) |
| **SC-005** an overdue open request flagged once; a fulfilled/rejected one never | ✅ DONE | `rights-request-overdue-sweeper.spec.ts` (FLAGGED-ONCE + NEVER-TERMINAL) |
| **SC-006** no audit payload contains subject PII | ✅ DONE | `us1-rights-request-lifecycle.spec.ts` (received payload excludes display name + email); typed PII-free constructors in `rights-request-events.ts` |

## Safety invariants (named loudly in tests)

| Invariant | Where proven |
| --- | --- |
| **NO-FULFIL-BEFORE-VERIFY** | `no-fulfil-before-verify.spec.ts` |
| **APPEND-ONLY** (`APPEND-ONLY-LEDGER`) | `rights-request-append-only.spec.ts`; DB trigger in `migrations-extra/append_only.sql` |
| **TENANT-ISOLATED** | `rights-request-tenant-isolation.spec.ts` |
| **IDEMPOTENT-FULFIL** (`IDEMPOTENT` / `IDEMPOTENT-REPLAY`) | `us1-rights-request-lifecycle.spec.ts`, `rights-erasure-fulfilment.spec.ts` |
| **OVERDUE-EXACTLY-ONCE** (`FLAGGED-ONCE`) | `rights-request-overdue-sweeper.spec.ts` |

## Cross-cutting backstops (041 always-on gates)

- **Tenant isolation matrix** (`apps/api/test/tenant-isolation-matrix.spec.ts`): add ONE `ISOLATION_MATRIX` row to cover a representative org-scoped GET (`GET /orgs/{orgId}/rights-requests/{id}`) on top of the per-feature `rights-request-tenant-isolation.spec.ts`.
- **Audit PII-freeness generalized** (`apps/api/test/audit-pii-free-generalized.spec.ts`): one representative `rights_request.*` action recorded with a forbidden-key payload asserts the stored row is scrubbed; `RIGHTS_REQUEST_ACTIONS` is in `AuditRecorder.KNOWN_ACTIONS`.

## Out of scope (descoped follow-ups, NOT dropped)

- [ ] Self-service data-principal submission surface (public/token path) — admin-recorded only here.
- [ ] Automated WITHDRAWAL through a `@Global` consent-withdrawal seam + automated CORRECTION mutation (recorded-transition only here, to avoid a ConsentModule import cycle).
- [ ] ACCESS export-bundle generation (reuse `accounts.service.export()` shape) — recorded fulfilment only.
- [ ] `apps/web` / `apps/admin` / `apps/mobile` rights-request surfaces.
- [ ] A real `IdentityVerificationPort` adapter (email-OTP / KYC) bound in place of the mock.

## Validation record (reverse-documentation, 2026-06-21)

Every FR (FR-001…FR-010) and SC (SC-001…SC-006) is implemented in the merged `apps/api/src/rights` module and proven by a named integration test in `apps/api/test`. The five safety invariants each have a dedicated loudly-named test. The transition ledger's append-only guarantee is enforced at the Postgres level (the `data_principal_rights_transition_no_update` / `_no_delete` triggers reusing `audit_append_only()`), and the request row is intentionally mutable (no trigger). The audit registry (`RIGHTS_REQUEST_ACTIONS`) is wired into `KNOWN_ACTIONS`, so every emit is validated at runtime. **Result: all requirements DONE / shipped.**
