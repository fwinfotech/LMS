# Implementation Plan: 031-crisis-safety

## Tech context
NestJS 11 ESM (apps/api), Prisma 7.8 (packages/database), strict TS, class-validator DTOs, AuditRecorder (Article XIV), TenantPrismaService + @OrgScoped for admin, @Public + raw PRISMA for participant surfaces. Reuses the additive-gate-before-mintToken seam in media (JOIN_CONSENT_GATE_PORT precedent) and the template requiredSteps materialization.

## Constitution check
- Article VII tenant scoping: every model organizationId; tenant catalog registration + test. PASS.
- Article XI frozen interfaces: media.service.ts mintToken response UNCHANGED; the new port is additive in media/. PASS.
- Article XIV audit: 4 new actions, PII-free builders. PASS.
- Article X server-authoritative: gating is synchronous + idempotent; no client-trusted state. PASS.
- Default-deny: host-only escalation + @OrgScoped admin. PASS.
- Media reality: NO live SFU; notify behind mock port; realtime banner deferred. PASS.

## Reuse-vs-new
- NEW: apps/api/src/crisis module (5 src files + dto + mappers + notify port) + 2 schema models + 2 enums + 2 RequiredStepType values + CRISIS_SAFETY_ACTIONS + crisis-events.ts.
- ADDITIVE to media: crisis-readiness-gate.port.ts + 1 service method + 2 module lines.
- REUSE: required-step materialization, host checklist, consent-session/admin controller templates, append_only.sql trigger, AuditRecorder, existing RBAC permissions.

## Build order
1. Schema: models + enums + RequiredStepType values; migrate --create-only --name 031_crisis_safety; add triggers to migration.sql + append_only.sql; migrate dev. Register tenant models + test.
2. Shared: CRISIS_SAFETY_ACTIONS (audit.ts) + index re-export + recorder KNOWN_ACTIONS; widen template-config requiredSteps validator.
3. Media seam: crisis-readiness-gate.port.ts (port + safe default) in media/; inject + requireCrisisReadiness in mintToken.
4. Crisis module: services, controllers, DTOs, mappers, events, notify port; module wiring; app.module registration; media.module rebind via useExisting.
5. Templates: seed requiredSteps += LOCATION/EMERGENCY_CONTACT; required-steps.service REQUIRED_STEP_TYPES + verdict routing; recording gate port union widen.
6. Contract: openapi:emit + api-client generate.
7. Tests: crisis.e2e-spec.ts (8 invariants) + tenant.test update.
8. Gate: typecheck && lint && test && build.

## Risks → mitigations
See the risks list (request-scope trap, cycle via port-in-media, enum-widening fan-out, PII-on-row, escalation idempotency, RBAC reuse). All mitigated by following named precedents.