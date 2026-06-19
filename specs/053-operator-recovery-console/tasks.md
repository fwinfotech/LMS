# Tasks: Operator Recovery Console

**Feature ID:** `053-operator-recovery-console` · plan: `specs/053-operator-recovery-console/plan.md`

> One test task per code task (Art. XX). `[P]` = parallelizable (independent files). Tag each task with
> its capability ID(s) where applicable. Build in layer order.

## Phase 1 — Setup
- [ ] T001 [setup] Create `apps/api/src/modules/operator-recovery` with `domain/`, `application/`,
  `infrastructure/`, `presentation/` folders and `operator-recovery.tokens.ts` (`OPERATOR_GRANT_REPOSITORY`,
  `LEGAL_HOLD_REPOSITORY`, `RECOVERY_RESOLUTION_REPOSITORY`, `DEAD_LETTER_SOURCE`, `PARKED_DELIVERY_SOURCE`,
  `RECOVERABLE_REQUEST_SOURCE`). [OPS-RECOVERY]
- [ ] T002 [setup] Add config `RECOVERY_BULK_MAX` (default 100) and `RECOVERY_RESEND_RATE` (default 5)
  to the api config schema/env; expose via the existing config provider — operator-tunable, never absent
  (FR-016). [OPS-RECOVERY]

## Phase 2 — Schema & data model
- [ ] T010 [schema] Add Prisma models `PlatformOperatorGrant` (id, tenantId, accountId, grantedBy,
  grantedAt, revokedAt; `@@unique([tenantId, accountId])`, `@@index([tenantId, revokedAt])`), `LegalHold`
  (id, tenantId, subjectId, reasonCode, placedBy, placedAt, releasedBy, releasedAt;
  `@@index([tenantId, subjectId, releasedAt])`), `RecoveryResolution` (id, tenantId, sourceKind, sourceId,
  resolution, reasonCode, resolvedBy, resolvedAt; `@@unique([tenantId, sourceKind, sourceId])`,
  `@@index([tenantId, sourceKind])`) in `packages/database`; create migration; document the net-new `held`
  value in the `ErasureRequest.status` vocabulary (no column change); update the test-harness TRUNCATE
  list. [OPS-RECOVERY]
- [ ] T011 [test] Schema/invariant test in `operator-recovery.invariant.test.ts`: `@@unique([tenantId,
  accountId])` rejects a second live grant; `RecoveryResolution @@unique([tenantId, sourceKind, sourceId])`
  rejects a duplicate resolution; a cross-tenant read of grants/holds/resolutions returns 0 (Art. IV). [OPS-RECOVERY]

## Phase 3 — Domain (pure)
- [ ] T020 [domain] Value object `OperatorAuthority` + pure `BulkCeiling.assertWithinCeiling(n, max)`
  (n <= max else validation refusal), `ResendPace.intervalMs(rate)` (`1000 / rate`), `ParkedAge.of(now,
  since)` in `domain/`; typed errors `RecoveryForbiddenError` (403), `InvalidRecoveryStateError` (409),
  `RecoveryValidationError` (422), `RecoveryNotFoundError` (404). [OPS-RECOVERY]
- [ ] T021 [test] Domain unit tests in `operator-recovery.domain.test.ts`: ceiling guard passes at max /
  refuses at max+1; `ResendPace` interval (5/s → 200ms); `ParkedAge` derivation; each typed error carries
  its machine-readable code. [OPS-RECOVERY]
- [ ] T022 [domain] Read-model types + state mapper in `domain/`: `DeadLetterEntry`, `ParkedDelivery`
  (no payload/signature fields), `RecoverableRequest` with `mapState` (`pending|processing→in_progress`,
  `completed→complete`, `failed→set_aside`, `held→held`), `BulkOutcome`; ports `DeadLetterSource`,
  `ParkedDeliverySource`, `RecoverableRequestSource`, `OperatorGrantRepository`, `LegalHoldRepository`
  (incl. `hasActiveHold(tenantId, subjectId)`), `RecoveryResolutionRepository`. [OPS-RECOVERY]
- [ ] T023 [test] Domain unit tests in `operator-recovery.state-map.test.ts`: `mapState` covers every
  source status; `ParkedDelivery` read model never exposes payload/signature. [OPS-RECOVERY]

## Phase 4 — Application (use cases)
- [ ] T030 [app] Extend `PolicyService` with `canOperateRecovery(actor): boolean` — fail-closed:
  `super_admin`, or a non-revoked `PlatformOperatorGrant` for `(tenantId, accountId)`; else false. [OPS-RECOVERY]
- [ ] T031 [test] Unit tests in `can-operate-recovery.test.ts`: super_admin true; granted account true;
  revoked grant false; org_admin without grant false; cross-tenant grant false (FR-014). [OPS-RECOVERY]
- [ ] T032 [app] `OperatorRecoveryService` dead-letter use cases — `listDeadLetter` (tenant-scoped page),
  `replay` (authority + tenant check, tx status reset to `pending`/due-now, redelivery wrapped in `runOnce`,
  audit `recovery.replayed`; on missing aggregate refuse with `origin_missing` and mark unresolvable),
  `bulkReplay` (enforce ceiling, per-item `BulkOutcome`), `resolveUnresolvable` (record `RecoveryResolution`,
  audit `recovery.marked_unresolvable`); no HTTP/SQL/cache. [OPS-RECOVERY]
- [ ] T033 [test] Use-case unit tests in `dead-letter.usecase.test.ts` (clock + ids injected): refuses
  without `canOperateRecovery`; replay resets + audits; missing aggregate → refused+unresolvable; bulk over
  ceiling refused before any work; bulk returns per-item outcome. [OPS-RECOVERY]
- [ ] T034 [app] `OperatorRecoveryService` webhook use cases — `listParkedDeliveries` (tenant + optional
  endpoint), `resend` (authority + tenant check, reset `WebhookDelivery` to pending/`nextAttemptAt` offset
  by `ResendPace`, payload+signature preserved, audit `recovery.resent`), `bulkResend` (ceiling + per-destination
  pacing, per-item `BulkOutcome`). [OPS-RECOVERY]
- [ ] T035 [test] Use-case unit tests in `webhook-resend.usecase.test.ts`: resend never mutates
  payload/signature; reset offsets `nextAttemptAt` by the pace interval; bulk paces per destination and
  enforces ceiling; audit recorded with ids/counts only. [OPS-RECOVERY]
- [ ] T036 [app] `OperatorRecoveryService` request + hold use cases — `listRequests` (tenant, mapped
  state), `retryRequest` (authority + tenant check, resume idempotent fulfiller/executor, 409 if not
  retryable, audit `recovery.request_retried`), `placeHold` (409 if active hold exists, audit
  `recovery.hold_placed`), `releaseHold` (409 if not active, audit `recovery.hold_released`),
  `listHolds`. [OPS-RECOVERY]
- [ ] T037 [test] Use-case unit tests in `requests-holds.usecase.test.ts`: retry refuses non-retryable
  state (409); place refuses duplicate active hold (409); release refuses non-active hold (409); each
  writes attributed audit with no PII/secret. [OPS-RECOVERY]
- [ ] T038 [app] `OperatorRecoveryService` operator-grant admin use cases — `grantOperator` (gated by
  `canManageMembers`, 409 if live grant exists, audit `recovery.operator_granted`), `revokeOperator`
  (soft-revoke via `revokedAt`, audit `recovery.operator_revoked`), `listOperators`. [OPS-RECOVERY]
- [ ] T039 [test] Use-case unit tests in `operator-admin.usecase.test.ts`: grant refused without
  `canManageMembers` (403); duplicate live grant refused (409); revoke sets `revokedAt` and denies
  subsequent recovery; audit recorded. [OPS-RECOVERY]

## Phase 5 — Infrastructure (adapters)
- [ ] T040 [infra] `PrismaOperatorGrantRepository` (create, soft-revoke, `findLiveGrant(tenantId,
  accountId)` for `canOperateRecovery`, `listActive`) over `getClient('primary')`, tenant-scoped. [OPS-RECOVERY]
- [ ] T041 [test] Integration against local Postgres in `operator-grant.repo.integration.test.ts`: live
  grant lookup, revoke makes it non-live, cross-tenant isolation. [OPS-RECOVERY]
- [ ] T042 [infra] `PrismaLegalHoldRepository` — `place`, `release` (set `releasedBy`/`releasedAt`),
  `hasActiveHold(tenantId, subjectId)` (the executor gate, uses `@@index([tenantId, subjectId,
  releasedAt])`), `listActive`/`list`, tenant-scoped. [OPS-RECOVERY]
- [ ] T043 [test] Integration in `legal-hold.repo.integration.test.ts`: `hasActiveHold` true while
  `releasedAt` null and false after release; cross-tenant isolation. [OPS-RECOVERY]
- [ ] T044 [infra] `PrismaRecoveryResolutionRepository` — `record` (upsert one per `(tenantId, sourceKind,
  sourceId)`, retained never deleted), `find`, list-with-resolved filter; tenant-scoped. [OPS-RECOVERY]
- [ ] T045 [test] Integration in `recovery-resolution.repo.integration.test.ts`: resolution persists and
  is retained; duplicate `(tenantId, sourceKind, sourceId)` rejected; resolved entries excluded from active
  list unless `resolved=true`. [OPS-RECOVERY]
- [ ] T046 [infra] Read sources — `PrismaDeadLetterSource` (`OutboxEvent` `status='dead'` → `DeadLetterEntry`,
  joins `RecoveryResolution` for `unresolvable` flag), `PrismaParkedDeliverySource` (`WebhookDelivery`
  `status='dead'` → `ParkedDelivery`, payload/signature excluded), `PrismaRecoverableRequestSource`
  (`DataExportRequest`/`ErasureRequest` → `RecoverableRequest` mapped state); all tenant-filtered,
  paginated. [OPS-RECOVERY]
- [ ] T047 [test] Integration in `recovery-sources.integration.test.ts`: each source returns only
  tenant rows in the parked state, paginates, and the delivery source omits payload/signature. [OPS-RECOVERY]
- [ ] T048 [infra] Replay/resend status-reset adapters wiring onto existing paths — `replay` resets
  `OutboxEvent` (`status='pending'`, `availableAt=now()`, attempts preserved) so `OutboxDispatcher.tick`
  redelivers (guarded by `runOnce`); `resend` resets `WebhookDelivery` (`status='pending'`,
  `nextAttemptAt=now()+pace`) so `IntegrationsService.deliverDue` drains it; both in a tx, no new
  queue. [OPS-RECOVERY]
- [ ] T049 [test] Integration in `replay-resend.integration.test.ts`: replayed event redelivered exactly
  once through `OutboxDispatcher` with `runOnce` dedup (double replay → single effect); re-send preserves
  payload+signature and drains via `deliverDue`. [OPS-RECOVERY]
- [ ] T04A [infra] `ErasureExecutor` hold-gate step — `execute` first calls
  `legalHolds.hasActiveHold(tenantId, subjectId)`; an active hold sets the request `held` and returns
  without destroying the crypto-shred key or running erasers (every erasure path honors the hold,
  FR-010). [OPS-RECOVERY]
- [ ] T04B [test] Integration in `held-erasure.integration.test.ts`: erasure under an active hold leaves
  the request `held` and never destroys the key; releasing the hold lets the next executor run complete it
  exactly once; subject-initiated erasure is gated identically. [OPS-RECOVERY]
- [ ] T04C [infra] Request-retry resume adapter — `retryRequest` resumes the idempotent
  `ExportFulfiller`/`ErasureExecutor` inline via the existing resume path; completes exactly once. [OPS-RECOVERY]
- [ ] T04D [test] Integration in `request-retry.integration.test.ts`: retrying a set-aside export/erasure
  completes exactly once — no second copy, no partial re-erase — and double retry is a no-op. [OPS-RECOVERY]

## Phase 6 — Presentation
- [ ] T050 [api] `RecoveryOperatorGuard` (mirrors `canOperateRecovery`) and `OperatorRecoveryController`
  under `JwtAuthGuard` + the guard — dead-letter: `GET /v1/operator-recovery/dead-letter`,
  `POST .../dead-letter/{id}/replay` (202), `POST .../dead-letter/replay` (bulk, 200),
  `POST .../dead-letter/{id}/resolve` (200); `class-validator` DTOs; `Idempotency-Key` honored; principal
  supplies tenant + actor; OpenAPI tag `operator-recovery`; typed errors 403/404/409/422. [OPS-RECOVERY]
- [ ] T051 [test] Contract/e2e in `dead-letter.api.test.ts`: org_admin without grant gets 403 and no data;
  replay returns 202; bulk over ceiling returns 422; resolve returns 200; OpenAPI emit includes the
  routes. [OPS-RECOVERY]
- [ ] T052 [api] Webhook + request + hold routes on `OperatorRecoveryController` —
  `GET .../webhooks/deliveries`, `POST .../webhooks/deliveries/{id}/resend` (202),
  `POST .../webhooks/deliveries/resend` (bulk, 200); `GET .../requests`,
  `POST .../requests/{id}/retry` (200); `POST .../legal-holds` (201),
  `POST .../legal-holds/{id}/release` (200), `GET .../legal-holds`; DTOs + `Idempotency-Key`. [OPS-RECOVERY]
- [ ] T053 [test] Contract/e2e in `webhooks-requests-holds.api.test.ts`: resend 202; bulk resend over
  ceiling 422; retry of completed request 409; place duplicate hold 409; release non-active hold 409;
  deliveries list omits payload/signature. [OPS-RECOVERY]
- [ ] T054 [api] Operator-grant admin routes gated by `canManageMembers` —
  `POST /v1/operator-recovery/operators` (201), `DELETE .../operators/{id}` (200),
  `GET .../operators` (200); `Idempotency-Key` on POST. [OPS-RECOVERY]
- [ ] T055 [test] Contract/e2e in `operator-admin.api.test.ts`: non-member-manager gets 403; duplicate
  live grant 409; revoke returns `{ revoked: true }`; list returns active grants. [OPS-RECOVERY]

## Phase 7 — Wire & cross-module
- [ ] T060 [wire] `OperatorRecoveryModule` imports `AuthModule` (PolicyService), `DatabaseModule`,
  `IntegrationsModule` (`deliverDue`), `JobsModule` (`OutboxDispatcher`/`OutboxRepository`/`runOnce`),
  `DataRights`/export-erasure module (`ExportFulfiller`/`ErasureExecutor` resume), `AuditModule`; provides
  `OperatorRecoveryService` + the guard; binds the six tokens to their Prisma adapters; exports
  `LegalHoldRepository` so `ErasureExecutor` consults `hasActiveHold`; rebinds the executor to the
  hold-gated step. [OPS-RECOVERY]
- [ ] T061 [wire] Register the `recovery.*` audit action codes (`recovery.replayed`, `recovery.resent`,
  `recovery.request_retried`, `recovery.hold_placed`, `recovery.hold_released`,
  `recovery.marked_unresolvable`, `recovery.operator_granted`, `recovery.operator_revoked`) and regenerate
  `@repo/api-client` from the new OpenAPI routes. [OPS-RECOVERY]

## Phase 8 — Frontend
- [ ] T070 [ui] `apps/admin` Recovery area shell — route-gated to operator-grant holders (hidden/forbidden
  otherwise), nav entry extending 031's admin shell; TanStack Query cache keys `recovery-dead-letter`,
  `recovery-deliveries`, `recovery-requests`, `recovery-holds`, `recovery-operators` over
  `@repo/api-client`; i18n, light/dark, `prefers-reduced-motion`, WCAG 2.1 AA. [OPS-RECOVERY]
- [ ] T071 [ui] Dead-letter panel (`apps/admin/.../recovery/DeadLetterPanel.tsx`) — list type/ref/attempts/
  last error/parked-since; single replay + bulk-select honoring the 100 ceiling with per-item outcome
  display; resolve (mark unresolvable/dismiss) with reason; confirm dialog on destructive actions;
  empty/loading/error states. [OPS-RECOVERY]
- [ ] T072 [ui] Webhook re-send panel + Requests panel + Legal-holds panel
  (`apps/admin/.../recovery/`) — deliveries per destination with single/bulk re-send (ceiling + pacing
  surfaced); request list with mapped state + retry; place/release hold with reason and confirm; operator
  grant admin sub-view (super_admin/owner). [OPS-RECOVERY]

## Safety invariants (Art. II — must be in `test:invariants:gate`)
- [ ] INV-1 OPERATOR-ONLY-FAIL-CLOSED: every recovery view and action is refused unless
  `canOperateRecovery(actor)`; an org_admin without a grant sees no recovery data (FR-014).
- [ ] INV-2 TENANT-ISOLATION: every source read and action filters by `tenantId`; no path reaches another
  org's parked work, deliveries, requests, holds, or grants (FR-012, SC-007; Art. IV).
- [ ] INV-3 REPLAY-EFFECTIVELY-ONCE: a replayed event redelivered through the outbox is deduped by
  `runOnce`/`ProcessedMessage`; double replay (or replay of an already-processed row) never duplicates the
  effect (FR-003, SC-002).
- [ ] INV-4 HELD-ERASURE-NEVER-CARRIED-OUT: while a `LegalHold` is active for a subject, `ErasureExecutor`
  leaves the request `held` and never destroys the key or runs erasers — across every erasure path
  (FR-010, SC-005).
- [ ] INV-5 RETRY-EXACTLY-ONCE: export/erasure retry resumes the idempotent executor and completes exactly
  once — no second copy, no partial re-erase (FR-009, SC-004).
- [ ] INV-6 NEVER-SILENTLY-DISCARDED: a refused replay is marked `unresolvable` and retained with its
  reason; no parked item is auto-aged-out or purged (FR-013/015, SC-001).
- [ ] INV-7 BULK-WITHIN-CEILING: a single bulk replay/re-send never exceeds `RECOVERY_BULK_MAX`;
  over-ceiling is refused before any work (FR-016, SC-008).
- [ ] INV-8 NO-PII-OR-SECRET-IN-AUDIT: every recovery `AuditRecord` carries ids/counts only — no PII,
  no payload, no signature (FR-011, SC-006).
