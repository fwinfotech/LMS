## Phase 1 — schema + shared + audit (foundation)
- T001 schema.prisma: add the 030 enums + 4 models + back-relations (MediaSession/Recording/Organization). [P]
- T002 migrations-extra/append_only.sql: append the 030 trigger block (privilege_interval_event + sealed_session_access_event no_update/no_delete). [P]
- T003 prisma migrate dev --create-only --name 030_privilege_evidence; paste the triggers into migration.sql tail; prisma migrate dev (regenerates client).
- T004 packages/shared/src/audit.ts: PRIVILEGE_ACTIONS + PrivilegeAction + union member; index.ts re-export. [P]
- T005 apps/api/src/audit/audit-recorder.service.ts: spread ...PRIVILEGE_ACTIONS into KNOWN_ACTIONS. [P]
- T006 apps/api/src/audit/privilege-events.ts: typed PrivilegeEvents builders.

## Phase 2 — ports + registry + redaction mock
- T007 apps/api/src/recording/recording-privilege.registry.ts: the empty registry RecordingModule provides+exports.
- T008 apps/api/src/privilege/privilege-redaction.port.ts: PRIVILEGE_REDACTION_PORT + MockPrivilegeRedactionAdapter.
- T009 apps/api/src/config/env.ts: PRIVILEGE_RESOLVE_SWEEP_ENABLED + accessor.

## Phase 3 — services (control plane)
- T010 recording-manifest.service.ts: pure interval-subtraction deriver + RecordingManifestDto assembly (+ unit spec).
- T011 privilege.service.ts: host mark-start/mark-stop (resolvePrincipal, requireHostOrDeny, requireLiveSession, one-open CAS, active-recording stamp, events+audit, indicator push).
- T012 sealed-session.service.ts: seal/unseal (idempotent upsert, P2002 catch) + requireSealedAccess default-deny gate.
- T013 privilege.sweeper.ts: resolvePending() + gated @Cron.

## Phase 4 — controllers + DTOs + module
- T014 dto/privilege.dto.ts (explicit @ApiProperty type:). [P]
- T015 privilege.controller.ts (@Public /session marks + seal/unseal).
- T016 privilege-admin.controller.ts (@OrgScoped recording:read manifest + logs).
- T017 privilege.module.ts (imports, providers, onModuleInit self-register into the registry).
- T018 recording.module.ts: provide+export RecordingPrivilegeRegistry; wire serve path.
- T019 recording-access.service.ts: manifest-aware serve via PRIVILEGE_REDACTION_PORT + SESSION_SEALED gate.
- T020 app.module.ts: register PrivilegeModule.

## Phase 5 — contract + tests
- T021 emit openapi + pnpm --filter @repo/api-client generate.
- T022 test/privilege-helpers.ts. [P]
- T023 us1-privilege-marking.spec.ts.
- T024 us2-privilege-manifest-exclusion.spec.ts (THE invariant).
- T025 us3-sealed-session-access.spec.ts.
- T026 privilege-append-only.spec.ts.
- T027 privilege-tenant-isolation.spec.ts.
- T028 privilege-audit-coverage.spec.ts.
- T029 privilege-resolve-sweep.spec.ts.
- T030 privilege-owned-seam.spec.ts.

## Phase 6 — gate
- T031 pnpm -r typecheck && lint && build && test (green).

## Follow-ups (flagged, not dropped)
- F1 Live egress byte-level redaction behind PRIVILEGE_REDACTION_PORT (LiveKit egress cut).
- F2 LEGAL template seed defaulting privilege/seal posture (templates.seed.ts).
- F3 Auto-lock the lobby on seal (orthogonal).