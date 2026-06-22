# Plan — 035-clinical-documentation

## Decision: NEW module (clinical), a 031/033 sibling
Reasons: it OWNS a new domain (clinical records), it has its own append-only ledgers + encrypted blobs + retention sweeper, and it must stay acyclic. ClinicalModule imports ONLY [AuthModule, RbacModule, AuditModule]; no other module imports it. No @Public participant plane (clinical records are practitioner-authored), so unlike 031/033 there is no token-in-handler raw-client path — all surfaces are @OrgScoped admin routes via TenantPrismaService. This eliminates the request-scope trap of mixing the raw client and the tenant client.

## Reuse anchors (grounded)
- Encryption: OBJECT_STORAGE_PORT + FilesystemObjectStorageAdapter (recording/object-storage.port.ts:46,59), bound PRIVATELY in clinical.module.ts under clinical/<org>/<recordId>/v<seq>, AES-256-GCM RECORDING_ENC_KEY — the 033 transcription.module.ts:60 precedent exactly.
- Audit: AuditRecorder (@Global). New CLINICAL_ACTIONS block (additive) + KNOWN_ACTIONS spread.
- RBAC: consent:read / consent:manage reused (rbac.ts:72-73) — zero rbac.test.ts churn (the 031 crisis-admin.controller.ts:54,80 + 033 precedent). Body default-deny is a service-layer gate (attendance/booking own-scope precedent).
- Append-only: ClinicalNoteVersion + ClinicalAccessEvent get no_update/no_delete triggers reusing audit_append_only() (the ai_transcription_event / crisis_event precedent in append_only.sql).
- subjectKey: consent-subject.ts ('acct:<id>'|'guest:<id>'), the 031 PatientSafetyContext.subjectKey precedent.
- Retention sweeper: mirror transcription-retention.sweeper.ts exactly (FOR UPDATE SKIP LOCKED, guarded transition, legal-hold suppression).

## Control-plane vs follow-up
Control-plane (built now): schema + scoring + encryption + version-chain amendments + ICD-10 (frozen) + default-deny + audit + retention + the @OrgScoped API. Follow-ups (flagged): voice-to-note via SUMMARIZATION_PORT; live ICD-10 lookup; INTAKE required-step auto-satisfaction (avoids touching the media join gate); 020/021 integration; live S3.

## Tech / structure
apps/api/src/clinical/* (module, service, scoring-service, admin-controller, retention-sweeper, dto). packages/shared/clinical-instruments.ts + clinical-icd10.ts (frozen catalogs, shared with frontends, the rbac.ts table precedent). apps/api/src/audit/clinical-events.ts. Schema: 3 models + 3 enums + back-relations. ESM (.js imports, import type, no any, no console — Logger/pino).

## Cycle + request-scope analysis
No cycle: clinical imports only Auth/Rbac/Audit; nothing imports clinical. No raw-client/public-path: all @OrgScoped via TenantPrismaService; the sweeper uses the RAW global PRISMA client scoping by organizationId (the sweeper precedent). The version-sequence race is handled with a transactional max+1 / P2002 retry.

## Gate
pnpm -r typecheck && lint && build; emit openapi + api-client generate (controller/DTO added); api suite sharded (vitest --shard=N/4 --no-file-parallelism). Migration: create-only -> paste triggers + @@unique -> migrate:dev. Update tenant.ts + its catalog test + the audit-coverage taxonomy test.