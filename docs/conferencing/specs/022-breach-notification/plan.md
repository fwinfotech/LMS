# Plan — 022 Breach Notification

## Constitution check
- Article VII (tenant isolation): every breach query carries organizationId; cohort
  derivation filters by organizationId; foreign org → 404. PASS.
- Article X (server-authoritative, idempotent): dispatch is server-decided and made
  idempotent by the NotificationLog.dedupeKey + BreachNotification.dedupeKey unique
  guards (the 016 delivery precedent) — no @Cron needed for correctness. PASS.
- Article XI (frozen seams): consumes 016 NotificationDeliveryService.deliver and 009
  AuditRecorder.record UNCHANGED; adds enum values + audit actions additively. PASS.
- Article XIV (audit + PII-free): five breach.* events via the hash-chained recorder;
  payloads carry ids/reference/status/counts/class-labels only. PASS.
- Article XVI (reproducible DB): append-only triggers authored in migrations-extra and
  pasted into the generated migration tail (the erasure_execution precedent). PASS.
- Article XIX (frontends consume @repo/api-client only): API + DTO + contract regen; no
  direct DB access from a frontend. PASS (UI is a follow-up).

## Architecture
New module apps/api/src/breach (one-way import: breach → notifications/audit/rbac/auth;
nothing imports breach, so the graph is acyclic — the integrations/consent precedent).

- BreachController (@OrgScoped, @RequirePermission) — the org-admin plane; resolves
  organizationId + actor and delegates.
- BreachService (SINGLETON, @Inject(PRISMA) + AuditRecorder + cohort + dispatcher) —
  lifecycle + audit; explicit organizationId on every query (it CANNOT use the
  request-scoped TenantPrismaService because it is consumed by singleton collaborators).
- BreachCohortService — derives {accounts, guests} from AttendanceRecord + Recording +
  GuestIdentity (the resolveParticipants join, returning ids).
- BreachNotificationDispatcher (SINGLETON) — for the Board + each principal, calls
  NotificationDeliveryService.deliver (new kinds, auditNotable) and writes one append-only
  BreachNotification ledger row keyed by dedupeKey (P2002 → DEDUPED).

Two tables: BreachIncident (MUTABLE — status lifecycle) and BreachNotification
(APPEND-ONLY — per-dispatch evidence; compute-then-create, never updated). This is the
deliberate split: a lifecycle needs UPDATE, evidence must be immutable.

## Data flow
create → OPEN → assess (cohort counts persisted) → ASSESSED → notify (board +
per-principal deliver() + ledger writes) → NOTIFIED → close → CLOSED.

## Test strategy
Integration via test/helpers.ts (fresh org per test). Named safety-invariant tests:
IDEMPOTENT-DISPATCH, APPEND-ONLY-BREACH-NOTIFICATION, TENANT-ISOLATED-COHORT,
NO-NOTIFY-BEFORE-ASSESS, AUDIT-COVERAGE-PII-FREE, RBAC-DEFAULT-DENY. Unit: cohort
dedupe/erased-exclusion; dedupe-key shape. Shared: rbac matrix test picks up the two new
permissions (Auditor read-only proven).

## Gate
pnpm --filter @repo/api openapi:emit (new kinds+DTOs) → pnpm --filter @repo/api-client
generate (commit schema.ts) → pnpm -r typecheck && lint && test && build.
DB: pnpm --filter @repo/database migrate:dev -- --name 022_breach_notification, then paste
the breach_notification append-only DO-block into the generated migration.sql tail.