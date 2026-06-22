# Tasks — 022 Breach Notification (layer-ordered)

## Shared + RBAC (do first — they gate the recorder + matrix)
- [ ] T001 packages/shared/src/audit.ts: add BREACH_ACTIONS const + BreachAction type;
      add BreachAction to AuditEventInput.action union.
- [ ] T002 packages/shared/src/rbac.ts: add 'breach:read'/'breach:manage' to PERMISSIONS;
      grant to OWNER/ADMIN (both) + AUDITOR (read); add breach:manage to
      MUTATING_PERMISSIONS and PRIVILEGED_PERMISSIONS. Update rbac.test.ts expectations.

## Database
- [ ] T003 schema.prisma: add BreachIncident (mutable) + BreachNotification (append-only
      @@map) models + the five enums; add Organization back-relations.
- [ ] T004 migrate:dev --name 022_breach_notification.
- [ ] T005 migrations-extra/append_only.sql: append a to_regclass-guarded DO block for
      breach_notification no_update/no_delete (reusing audit_append_only()); paste the same
      block into the generated migration.sql tail (Article XVI). Do NOT add a trigger to
      breach_incident.

## Audit wiring
- [ ] T006 apps/api/src/audit/breach-events.ts: typed BreachEvents constructors (PII-free).
- [ ] T007 apps/api/src/audit/audit-recorder.service.ts: spread ...BREACH_ACTIONS into
      KNOWN_ACTIONS. Update the audit-action taxonomy/coverage spec.

## Notifications wiring
- [ ] T008 schema.prisma NotificationKind: add BREACH_BOARD_NOTICE, BREACH_PRINCIPAL_NOTICE
      (then re-run migrate:dev — same migration or a follow-up named migration).
- [ ] T009 builtin-templates.ts: add en+hi DEFAULT built-ins for both new kinds; confirm
      isOptionalKind stays false (breach notices are REQUIRED, never comm-pref-suppressed).
- [ ] T010 (optional) config/env.ts: BREACH_BOARD_NOTICE_ADDRESS (default dpb@notifications.local).

## Breach module
- [ ] T011 apps/api/src/breach/breach-cohort.service.ts: derive {accounts, guests} (dedup;
      erasedAt:null; Recording.meetingId mapping; org-scoped).
- [ ] T012 apps/api/src/breach/breach-notification.dispatcher.ts: board + per-principal
      deliver() + append-only ledger writes keyed by dedupeKey (P2002 → DEDUPED).
- [ ] T013 apps/api/src/breach/breach.service.ts: lifecycle (create/assess/notify/close/
      list/get) + audit; SINGLETON, explicit organizationId; no-notify-before-assess guard.
- [ ] T014 apps/api/src/breach/dto/breach-incident.dto.ts: class-validator + explicit
      @ApiProperty type DTOs.
- [ ] T015 apps/api/src/breach/breach.controller.ts: @OrgScoped + @RequirePermission routes.
- [ ] T016 apps/api/src/breach/breach.module.ts: imports
      [RbacModule, AuthModule, AuditModule, NotificationsModule]; providers/controllers.
- [ ] T017 apps/api/src/app.module.ts: register BreachModule.

## Tests + contract + gate
- [ ] T018 apps/api/src/breach/breach.integration.spec.ts: IDEMPOTENT-DISPATCH,
      APPEND-ONLY-BREACH-NOTIFICATION, TENANT-ISOLATED-COHORT, NO-NOTIFY-BEFORE-ASSESS,
      AUDIT-COVERAGE-PII-FREE, RBAC-DEFAULT-DENY.
- [ ] T019 Unit: cohort dedupe/erased-exclusion; breach dedupe-key shape.
- [ ] T020 openapi:emit → api-client generate (commit schema.ts).
- [ ] T021 Gate: pnpm -r typecheck && lint && test && build.

## Follow-ups (recorded, not built)
- [ ] F1 @Cron BREACH_DEADLINE_SWEEP_ENABLED 72h-deadline reminder (analytics-refresh
      sweeper pattern: env-gated, directly-invocable, SKIP LOCKED, idempotent).
- [ ] F2 web/admin UI surface for the breach console.
- [ ] F3 live Board/email transport (operational swap, no interface change).