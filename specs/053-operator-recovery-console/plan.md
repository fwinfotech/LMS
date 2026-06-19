# Implementation Plan: Operator Recovery Console

**Feature ID:** `053-operator-recovery-console`
**Inputs:** `speckit-prompts/053-operator-recovery-console/plan.md` · spec: `specs/053-operator-recovery-console/spec.md`

> Implement per `.specify/memory/constitution.md`. Run the **Constitution Check** before Phase 0 research
> and re-check after Phase 1 design (record any deviation in Complexity Tracking).

## Technical Context (fill all nine)

- **Language/Version:** TypeScript 5.9 strict (Node.js 24 LTS) on backend; React 19 + Vite for the admin
  Recovery area. All Article-XVII flags on.
- **Primary Dependencies:** NestJS 11, Prisma 7 (`@prisma/adapter-pg`) via `@repo/database`,
  `@nestjs/swagger`, `class-validator` (internal DTOs); `@repo/shared-kernel`
  (`Clock`/`IdGenerator`, `ForbiddenError`/`NotFoundError`, `AuditRecordPort`); `@repo/jobs`
  (`OutboxDispatcher`/`OutboxRepository`, `runOnce`/`ProcessedMessage`, `appendToOutbox`); reuses
  `IntegrationsService.deliverDue` (028) for webhook drain, `ExportFulfiller`/`ErasureExecutor` (037/026)
  for request resume, `PolicyService` (008) extended with `canOperateRecovery`, `verifyAuditChain` (025).
  Admin UI: TanStack Query v5, React Router v7, `@repo/ui-web`, `@repo/design-tokens`, `@repo/i18n`,
  `@repo/api-client` (generated).
- **Storage:** PostgreSQL — net-new models `PlatformOperatorGrant`, `LegalHold`, `RecoveryResolution`;
  **reads** existing `OutboxEvent` (`status='dead'`), `WebhookDelivery` (`status='dead'`),
  `DataExportRequest`/`ErasureRequest` (`status='failed'`/`held`). Replay/resend are tenant-scoped Prisma
  `updateMany` status resets back onto the existing dispatch/drain paths; no new raw-SQL picker is added
  (the source pickers in 003/028 already use `FOR UPDATE SKIP LOCKED`).
- **Testing:** Vitest — unit (`canOperateRecovery` grant/revoke/super_admin, bulk-ceiling guard, resend
  pacing interval, state-map), integration (replay round-trip through `OutboxDispatcher` with `runOnce`
  dedup, re-send preserves payload+signature and drains via `deliverDue`, request retry resumes the
  idempotent executor exactly once, hold blocks erasure / release completes it, mark-unresolvable retains
  the row, operator grant/revoke), invariants-gate (operator-only fail-closed access, cross-tenant
  isolation, held-erasure-never-carried-out, effectively-once replay, retry-exactly-once). Contract via
  the shared OpenAPI emit + `@repo/api-client` regen.
- **Target Platform:** api (NestJS `modules/operator-recovery`), worker (reuses existing `deliverDue` and
  `OutboxDispatcher` drains — no new worker mode), admin SPA (`apps/admin` Recovery area).
- **Project Type:** SpecKit "Web application" (backend `apps/api` + `apps/worker` reuse + frontend
  `apps/admin`); 4-app monorepo extension applies to the admin UI only — no `apps/mobile` for this feature.
- **Performance Goals:** dead-letter / parked-delivery / request list reads p95 < 300ms (indexed
  status+tenant filter); single replay/re-send acknowledged p95 < 250ms (a status reset + audit write,
  redelivery is async); bulk action of 100 entries acknowledged p95 < 2s; held-erasure check adds
  < 5ms to the executor (one indexed point read).
- **Constraints:** operator-only fail-closed authz in the application layer (V) — distinct from org admin;
  tenant isolation (IV) on every source read and action; effectively-once replay via `runOnce` (VII);
  re-send via the existing single-owner delivery (VII/XIV) with content/origin unchanged; legal hold gates
  the erasure primitive (VI) so erasure is denied/suspended while held; append-only attributed audit on
  every action, no PII/secret (II/IX, V); typed errors 403 (no operator grant / cross-tenant) / 409
  (invalid-state) / 422 (validation incl. over-ceiling) / 404; `Idempotency-Key` on non-idempotent POSTs;
  pagination + `/v1` (X); timestamps UTC, INR/locale-correct UI (XV); WCAG 2.1 AA (XVI).
- **Scale/Scope:** parked work is exceptional, not high-volume — tens to low-thousands of dead-letter rows
  and parked deliveries per org at the worst; a handful of operator grants and legal holds per org; bulk
  actions capped at 100; designed so a re-drive never floods downstream processing or a partner.

## Constitution Check

- [x] Gate 1 (pre-research): no violations. Recovery actions are pure use cases on
  `OperatorRecoveryService` (no HTTP/SQL/Redis in the service — III/XII); authority decision lives in
  `PolicyService.canOperateRecovery` and is enforced in the application layer, not only the controller
  (V); every source read and action filters by `tenant_id` (IV); replay re-enters the single-owner outbox
  path and is effectively-once via `runOnce` (VII/XIV); re-send reuses the durable delivery queue and
  never alters payload/signature (VII); the legal hold gates the erasure crypto-shred primitive (VI);
  every action writes an append-only, attributed, redacted `AuditRecord` (II/IX); typed errors, `/v1`,
  pagination, `Idempotency-Key` (X); Zod is not needed — there is no untrusted external payload here
  (XVIII applies to inbound 028, not this console), internal DTOs use `class-validator`.
- [x] Gate 2 (post-design): re-checked. The new safety invariants (operator-only access,
  held-erasure-never-carried-out, effectively-once replay, retry-exactly-once, cross-tenant isolation) are
  added to `test:invariants:gate`. Deviations (no parked-work mirror table; operator authority modelled as
  an explicit grant rather than a ladder role; export/erasure retry runs inline via the existing resume
  path; replay/re-send reuse status resets onto existing pickers rather than a new queue) are scope-fitting
  reuse, recorded in Complexity Tracking — none is a constitution violation.

## Design notes

- **data-model.md:** net-new `PlatformOperatorGrant` (explicit operator authority,
  `@@unique(tenantId, accountId)`), `LegalHold` (`@@index(tenantId, subjectId, releasedAt)` — the
  active-hold lookup the executor consults), `RecoveryResolution` (terminal unresolvable/dismissed marker,
  retained — FR-013/015). Read models `DeadLetterEntry`, `ParkedDelivery`, `RecoverableRequest`,
  `BulkOutcome` over the existing source tables. VOs `OperatorAuthority`, `BulkCeiling`, `ResendPace`,
  `ParkedAge`. Invariants enumerated and gated. `ErasureRequest.status` gains `held`. No new outbox event.
- **contracts/:** REST under `/v1/operator-recovery/*` — dead-letter list/replay/bulk-replay/resolve,
  webhook deliveries list/resend/bulk-resend, requests list/retry, legal-holds place/release/list, and
  operator grant admin (super_admin/owner only). Typed errors 403/404/409/422; `Idempotency-Key` on POSTs.
  Internal contracts: `canOperateRecovery`, the `ErasureExecutor` hold-gate step, the replay/resend status
  resets, config (`RECOVERY_BULK_MAX`, `RECOVERY_RESEND_RATE`), and the `recovery.*` audit action codes.
  Regenerate `@repo/api-client`.
- **application:** `OperatorRecoveryService` use cases — `listDeadLetter`, `replay`, `bulkReplay`,
  `resolveUnresolvable`, `listParkedDeliveries`, `resend`, `bulkResend`, `listRequests`, `retryRequest`,
  `placeHold`, `releaseHold`, `listHolds`, `grantOperator`/`revokeOperator`/`listOperators`. Each validates
  operator authority + tenant scope, performs the status reset / resume / hold mutation in a tx, and writes
  the redacted audit record. `replay` wraps redelivery effect in `runOnce`; bulk paths enforce the ceiling
  and collect per-item `BulkOutcome`. No HTTP/SQL/cache in the service.
- **infrastructure:** Prisma over `getClient('primary')` for the three new tables and the tenant-scoped
  status resets; the existing `OutboxDispatcher`/`OutboxRepository` (003) and `IntegrationsService.deliverDue`
  (028) do the actual redelivery; `ExportFulfiller`/`ErasureExecutor` (037/026) do the resume. `LegalHold`
  repository exposes `hasActiveHold` to the executor. No new BullMQ queue / Redis usage.
- **presentation:** thin `OperatorRecoveryController` under `JwtAuthGuard` + `RecoveryOperatorGuard`
  (mirrors `canOperateRecovery`); `class-validator` DTOs; `Idempotency-Key` honored on POSTs; principal
  supplies tenant + actor; operator-admin routes guarded by `canManageMembers`.
- **frontend:** `apps/admin` new "Recovery" area (route-gated to operator-grant holders) over
  `@repo/api-client` + `@repo/ui-web`/`@repo/design-tokens` — four panels (Dead-letter, Webhook re-send,
  Requests, Legal holds) with bulk-select honoring the 100 ceiling, per-item outcome display, confirm
  dialogs on destructive actions, empty/loading/error states; TanStack Query owns server state
  (cache keys `recovery-dead-letter`, `recovery-deliveries`, `recovery-requests`, `recovery-holds`,
  `recovery-operators`); i18n, light/dark, reduced-motion, WCAG 2.1 AA. Extends 031's read-only surfaces.
- **observability:** spans for replay/redelivery, resend/drain, request-resume, hold place/release; log
  fields for tenant id, source kind, source id, operator account, bulk size, per-item outcome (no PII,
  no secret, no payload/signature); SLO signals for parked-entry count/age, replay success/failure, resend
  success/failure, held-erasure count, unresolvable count — surfaced through the 013 health signals.
- **quickstart.md:** grant an operator; park an event/delivery/request; list them; replay (and double-replay
  to prove effectively-once); re-send and confirm payload/signature unchanged; place a hold and watch an
  erasure refuse, then release and watch it complete; retry a set-aside request once; mark a missing-origin
  entry unresolvable; confirm an org_admin without the grant and a cross-tenant actor are refused.

## Complexity Tracking (deviations)

| Deviation | Why necessary | Simpler alternative rejected because |
|---|---|---|
| No `recovery_item` mirror table — the console reads the source parked stores (`OutboxEvent`/`WebhookDelivery`/`DataExportRequest`/`ErasureRequest`) directly | Keeps the console always-consistent with what the async machinery actually parked (FR-001/005/008, SC-001) with no sync job | A mirror duplicates the source of truth and drifts on every status change; rejected for a read-through over the existing tenant-aware indexes |
| Platform-operator authority is an explicit `PlatformOperatorGrant` + `canOperateRecovery`, not a new rung in the role ladder | The ladder is rank-ordered (org_admin already outranks instructor); recovery is an orthogonal capability "narrower than admin, separately granted" — an ABAC grant models that exactly and fails closed (FR-014, SC-007) | A new ladder rank would leak by rank comparison (sits above or below org_admin); reusing `canManageMembers` would open recovery to every org admin, which the spec forbids |
| Replay/re-send are tenant-scoped status resets back onto the **existing** dispatch (`OutboxDispatcher`) and drain (`deliverDue`) paths — no new queue | Preserves the single-owner delivery contract, SKIP-LOCKED claim, and retry/DLQ ladder (Art. VII/XIV); effectively-once via the existing `runOnce`/`ProcessedMessage` | A new replay queue/dispatcher would re-implement 003/028 delivery and risk a second source of truth for delivery state |
| Export/erasure retry resumes the idempotent `ExportFulfiller`/`ErasureExecutor` **inline** via the existing resume path, not a worker enqueue | The executors are already idempotent and resume-safe (`DataRightsService.resume`), so retry completes exactly once with no new path (FR-009, SC-004) | Building a parallel retry pipeline duplicates resume logic; moving fulfilment off the request path is 037's documented follow-up, not this slice |
| Legal hold introduced net-new (037 named it but no model/check exists) and enforced **inside `ErasureExecutor`**, not only in the console | Gating the erasure crypto-shred primitive makes *every* erasure path (operator- or subject-initiated) honor the hold — the fail-closed guarantee (FR-010, SC-005) | Enforcing the hold only in the console would leave `DataRightsService.requestErasure` able to erase a held subject |
| `held` added to the `ErasureRequest.status` string vocabulary rather than a new column/enum migration | `status` is already a documented free-string lifecycle; `held` is the suspend state the hold needs with no schema churn | A separate `suspended` boolean column would split the request's single lifecycle field and complicate the state map |
| No `LegalHoldPlaced/Released` outbox event emitted | No consumer needs it today; the hold is read synchronously by the executor and recorded as audit | Emitting an unconsumed event adds outbox surface for no benefit (consistent with 016's no-`CourseCompleted` reasoning) |
| Admin e2e (Playwright + axe) deferred; unit + server-side invariants cover the safety properties | Consistent with 031/030/032 — the dangerous guarantees are proven by backend invariants, not the UI | Skipping all verification rejected; the operator-only/tenant/hold invariants are gate-covered, e2e is the documented gap |
