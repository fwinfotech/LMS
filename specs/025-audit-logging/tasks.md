# Tasks: Audit Logging

**Feature ID:** `025-audit-logging` · plan: `specs/025-audit-logging/plan.md`

> One test task per code task (Art. XX). `[P]` = parallelizable (independent files). Tag each task with
> its capability ID(s) where applicable. Build in layer order. Reflects what was ACTUALLY built.

## Phase 1 — Setup
- [x] T001 [setup] Confirm the 001 `AuditRecordPort` / `AuditRecord` contract in `@repo/shared-kernel`
  and the global `AUDIT_RECORD` DI token are available to bind against (AUD).

## Phase 2 — Schema & data model
- [x] T010 [schema] `AuditLog` Prisma model in `packages/database/prisma/schema.prisma` — id (uuid v7),
  tenantId nullable, action, actorId nullable, resource/resourceId nullable, correlationId, payload JSON,
  prevHash, hash, createdAt; indexes `(tenant_id, created_at)` and `(resource, resource_id)`; mapped to
  `audit_log`. Append-only UPDATE/DELETE trigger registered in `migrations-extra` (owned by 002).
- [x] T011 [test] Invariant test asserting the 002 trigger rejects UPDATE and DELETE on `audit_log`
  (`audit-chain.invariant.test.ts`).

## Phase 3 — Domain (pure)
- [x] T020 [domain] Canonical-serialization + SHA-256 hash-link rule
  (`hash = sha256(prevHash ‖ canonical(record))`, canonical over the persisted business fields + prev
  hash, excluding occurredAt) in `common/audit/prisma-audit.adapter.ts` (AUD).
- [x] T021 [test] Hash-chain linking covered by the invariant test (prevHash of entry N == hash of
  entry N-1; first entry prevHash null).

## Phase 4 — Application (use cases)
- [x] T030 [app] `AuditService.list(actor, filter)` (action/resource filter, tenant-scoped, time-ordered,
  capped, **payload omitted**) and `AuditService.verify(actor)` (re-derive chain), each asserting the
  member-management capability via 008 `PolicyService` first (AUD).
- [x] T031 [test] Read-authz behavior — `assertAdmin` throws `ForbiddenError` for non-admins (covered via
  the policy guard / controller path).

## Phase 5 — Infrastructure (adapters)
- [x] T040 [infra] `PrismaAuditAdapter implements AuditRecordPort` — per-tenant
  `pg_advisory_xact_lock`, read prev chain head, compute hash, append in one transaction; and
  `verifyAuditChain(tenantId)` re-derivation (AUD).
- [x] T041 [test] Integration/invariant against local Postgres — three records form a verifying chain
  (`{ valid: true, count: 3 }`) (`audit-chain.invariant.test.ts`).

## Phase 6 — Presentation
- [x] T050 [api] `AuditController` (`@Controller({ path: 'audit', version: '1' })`, `JwtAuthGuard`) —
  `GET /v1/audit` (action/resource query) and `GET /v1/audit/verify`; OpenAPI `@ApiTags('audit')`;
  no write routes (AUD).
- [x] T051 [test] Contract: routes appear in the OpenAPI doc and `@repo/api-client` regenerates;
  unauthorized read returns 403.

## Phase 7 — Wire & cross-module
- [x] T060 [wire] Rebind the global `AUDIT_RECORD` provider from the in-memory adapter (001) to
  `PrismaAuditAdapter` so every feature's audit-record calls land in the hash-chained trail; register
  `AuditModule` (imports `AuthModule`).

## Safety invariants (Art. II — must be in `test:invariants:gate`)
- [x] INV-1 Append-only: the trail cannot be UPDATEd or DELETEd — the 002 DB trigger rejects both
  (asserted in `audit-chain.invariant.test.ts`).
- [x] INV-2 Tamper-evidence: the per-tenant hash chain links each entry to its predecessor and
  `verifyAuditChain` re-derives it, so any alteration, removal, or reorder breaks verification.
- [x] INV-3 No personal data on read: review responses omit the `payload` column entirely; only
  references and descriptors are returned.
- [x] INV-4 Single-source recording (Art. XIV): the audit-record port is the sole writer; entries are
  never re-published through the outbox (audit is a terminal sink).
