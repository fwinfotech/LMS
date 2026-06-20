import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module.js';
import { AuthModule } from '../auth/auth.module.js';
import { ConsentModule } from '../consent/consent.module.js';
import { RbacModule } from '../rbac/rbac.module.js';
import {
  OBJECT_STORAGE_PORT,
  FilesystemObjectStorageAdapter,
} from '../recording/object-storage.port.js';
import { TranscriptionController } from './transcription.controller.js';
import { TranscriptionAdminController } from './transcription-admin.controller.js';
import { TranscriptionAdminService } from './transcription-admin.service.js';
import { TranscriptionService } from './transcription.service.js';
import { TranscriptionRetentionSweeper } from './transcription-retention.sweeper.js';
import { BlockedByDefaultAiConsentGateAdapter } from './ai-consent-gate.port.js';
import {
  TRANSCRIPTION_PORT,
  MockTranscriptionAdapter,
} from './transcription.port.js';
import {
  SUMMARIZATION_PORT,
  MockSummarizationAdapter,
} from './summarization.port.js';
import {
  TRANSCRIPTION_RETENTION_POLICY_PORT,
  DefaultTranscriptionRetentionPolicyAdapter,
} from './transcription-retention-policy.port.js';

/**
 * TranscriptionModule (feature 033) — an 008/012 SIBLING module (a NEW module, NOT an extension
 * of ConsentModule/RecordingModule). This feature OWNS the AI-transcription control plane.
 *
 * Imports ConsentModule (for AI_CONSENT_GATE_PORT — the real evaluator-backed AI-consent gate,
 * bound there at the single gate-binding site) ONE-WAY; ConsentModule imports no consumer, so no
 * cycle. The object-storage seam is a PRIVATE FilesystemObjectStorageAdapter bound here (the
 * same env keys — RECORDING_ENC_KEY / RECORDING_STORAGE_DIR — reused under a DISTINCT
 * transcripts/<org>/<id> + summaries/<org>/<id> key namespace, the plan's documented fallback to
 * exporting RecordingModule's binding). Reuses the AuditRecorder (AuditModule, the live 009
 * hash-chained store), the public token-in-handler pattern (AuthModule/TokenService), and the
 * @OrgScoped/TenantPrismaService + @RequirePermission('consent:read') pattern (RbacModule) for
 * the admin transcript/summary read.
 *
 * The live ASR / Claude summarization are flagged follow-ups behind TRANSCRIPTION_PORT /
 * SUMMARIZATION_PORT (the deterministic mock adapters are bound today). The retention sweeper is
 * gated by TRANSCRIPTION_RETENTION_SWEEP_ENABLED (tests invoke sweepDueTranscriptions() directly).
 */
@Module({
  imports: [AuthModule, RbacModule, AuditModule, ConsentModule],
  controllers: [TranscriptionController, TranscriptionAdminController],
  providers: [
    TranscriptionService,
    TranscriptionAdminService,
    TranscriptionRetentionSweeper,
    // The AI-consent gate: the real evaluator-backed adapter is bound by ConsentModule (imported
    // above) at AI_CONSENT_GATE_PORT; the BlockedByDefault default is retained as the documented
    // default-deny fallback (AI is opt-in — it can never accidentally permit AI processing).
    BlockedByDefaultAiConsentGateAdapter,
    // The object store — a PRIVATE filesystem encrypt-at-rest binding (the 008 adapter class,
    // same env keys; a DISTINCT key namespace). NOT RecordingModule's exported binding.
    { provide: OBJECT_STORAGE_PORT, useClass: FilesystemObjectStorageAdapter },
    // The deterministic mock ASR + LLM (the live adapters are flagged follow-ups behind the ports).
    MockTranscriptionAdapter,
    MockSummarizationAdapter,
    { provide: TRANSCRIPTION_PORT, useExisting: MockTranscriptionAdapter },
    { provide: SUMMARIZATION_PORT, useExisting: MockSummarizationAdapter },
    // The retention policy — the safe per-vertical default (014 supplies the value later).
    DefaultTranscriptionRetentionPolicyAdapter,
    {
      provide: TRANSCRIPTION_RETENTION_POLICY_PORT,
      useExisting: DefaultTranscriptionRetentionPolicyAdapter,
    },
  ],
  exports: [TranscriptionService, TranscriptionRetentionSweeper],
})
export class TranscriptionModule {}
