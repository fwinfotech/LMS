## Technical context
NestJS 11 ESM, Prisma 7, Postgres 5434. New module apps/api/src/transcription — a 008/012 SIBLING (not an extension). Reuses 012's ConsentEvaluator/ConsentRequirementResolver and 008's OBJECT_STORAGE_PORT (AES-256-GCM) + retention-sweeper shape. Control-plane buildable now; live ASR/LLM behind mock ports (the MediaServerPort 008 precedent). No live SFU/ASR/LLM.

## Architecture
- AI-consent gate: AiConsentGatePort (transcription/) + REAL AiConsentGateAdapter (consent/ — injects ConsentEvaluator over raw PRISMA, no cycle). Bound + exported by ConsentModule (single declaration site, the four-gate precedent). Default BlockedByDefaultAiConsentGateAdapter enforces default-deny pre-bind.
- Persistence: AiTranscriptionSession / AiTranscriptionEvent (append-only, @@map ai_transcription_event + audit_append_only trigger) / AiSummary. Encrypted blobs via OBJECT_STORAGE_PORT, key namespace org/<id>/transcript|summary/<id>.
- Media effect: TranscriptionPort + SummarizationPort with deterministic mock adapters.
- Retention: TranscriptionRetentionSweeper (@Cron, env-gated, FOR UPDATE SKIP LOCKED, exactly-once), mirrors recording-retention.sweeper.ts.
- RBAC: admin read reuses consent:read (no matrix churn); @Public session surface = token-in-handler over raw PRISMA.

## Dependency / cycle analysis
TranscriptionModule imports AuthModule, RbacModule, AuditModule, ConsentModule (for ConsentEvaluator + AI_CONSENT_GATE_PORT), RecordingModule (for OBJECT_STORAGE_PORT export) — acyclic because ConsentModule/RecordingModule import no consumer. Fallback: bind a private FilesystemObjectStorageAdapter in TranscriptionModule (same env keys) if exporting OBJECT_STORAGE_PORT is undesirable.

## Migration procedure
prisma migrate dev --create-only --name 033_ai_transcription → hand-add the ai_transcription_event no_update/no_delete triggers to migration.sql (and append_only.sql) → prisma migrate dev → @repo/api-client generate after DTO/controller add.

## Gate
pnpm -r typecheck && lint && test && build; emit openapi + api-client generate before test.