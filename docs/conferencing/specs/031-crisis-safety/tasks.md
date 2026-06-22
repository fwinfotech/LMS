T001 [schema] Add enums CrisisEscalationKind, CrisisSeverity; add LOCATION, EMERGENCY_CONTACT to RequiredStepType; add models PatientSafetyContext (mutable, @@unique([meetingId,subjectKey])) and CrisisEvent (append-only, @@map crisis_event) with Organization/Meeting back-relations. [packages/database/prisma/schema.prisma]
T002 [migration] prisma migrate dev --create-only --name 031_crisis_safety; append crisis_event no_update/no_delete DO-block (consent_record template) to the generated migration.sql; add the same block to migrations-extra/append_only.sql; prisma migrate dev.
T003 [tenant] Register PatientSafetyContext + CrisisEvent in tenant.ts catalog; update tenant.test.ts expected list.
T004 [shared] Add CRISIS_SAFETY_ACTIONS + CrisisSafetyAction (audit.ts), | CrisisSafetyAction in AuditEventInput.action; re-export in index.ts.
T005 [recorder] Spread CRISIS_SAFETY_ACTIONS into KNOWN_ACTIONS (audit-recorder.service.ts).
T006 [shared] Widen buildMeetingTemplateConfigSchema requiredSteps validator to allow LOCATION/EMERGENCY_CONTACT.
T007 [audit] Create crisis-events.ts typed PII-free constructors (consent-events.ts mirror).
T008 [media-seam] Create media/crisis-readiness-gate.port.ts (CRISIS_READINESS_GATE_PORT + interface + AllowAllCrisisReadinessGateAdapter).
T009 [media] Inject CRISIS_READINESS_GATE_PORT + add requireCrisisReadiness() called after requireConsent in mintToken (media.service.ts).
T010 [crisis] DTOs (crisis.dto.ts) with explicit @ApiProperty type:.
T011 [crisis] crisis.mappers.ts.
T012 [crisis] crisis-notify.port.ts + NoopCrisisNotifyAdapter (flagged follow-up).
T013 [crisis] crisis-safety.service.ts (capture location/emergency-contact, raw PRISMA org-claim scope, idempotent upsert, flip required step, audit).
T014 [crisis] crisis-readiness-gate.adapter.ts (real gate reading MeetingRequiredStep).
T015 [crisis] crisis-escalation.service.ts (host/staff default-deny, append-only insert, P2002 idempotency, audit, notify).
T016 [crisis] crisis-session.controller.ts (@Public).
T017 [crisis] crisis-admin.controller.ts (@OrgScoped + reused consent:read/consent:manage).
T018 [crisis] crisis.module.ts; register in app.module.ts; rebind in media.module.ts via useExisting + import CrisisModule.
T019 [templates] templates.seed.ts requiredSteps += LOCATION/EMERGENCY_CONTACT; required-steps.service.ts REQUIRED_STEP_TYPES + verdict routing; recording/required-step-gate.port.ts union widen.
T020 [contract] pnpm --filter @repo/api openapi:emit; pnpm --filter @repo/api-client generate.
T021 [test] apps/api/test/crisis.e2e-spec.ts — the 8 invariants.
T022 [gate] pnpm -r typecheck && lint && test && build.