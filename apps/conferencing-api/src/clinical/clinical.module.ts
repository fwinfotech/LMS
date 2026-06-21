import { Module } from '@nestjs/common';

import { AuditModule } from '../audit/audit.module.js';
import { AuthModule } from '../auth/auth.module.js';
import { RbacModule } from '../rbac/rbac.module.js';
import {
  FilesystemObjectStorageAdapter,
  OBJECT_STORAGE_PORT,
} from '../recording/object-storage.port.js';
import { ClinicalService } from './clinical.service.js';
import { ClinicalAdminController } from './clinical-admin.controller.js';
import { ClinicalRetentionSweeper } from './clinical-retention.sweeper.js';
import { ClinicalScoringService } from './clinical-scoring.service.js';

/**
 * Feature 035 — ClinicalModule, a 031/033 SIBLING module (a NEW module, NOT an extension of
 * ConsentModule / TranscriptionModule / CrisisModule). This feature OWNS the tele-therapy
 * clinical-documentation control plane.
 *
 * Imports ONLY [AuthModule, RbacModule, AuditModule] to stay ACYCLIC — nothing imports
 * ClinicalModule, and ClinicalModule imports no consumer (no cycle). Unlike 031/033 there is NO
 * @Public participant plane (clinical records are practitioner-authored): EVERY surface is
 * @OrgScoped over the request-scoped TenantPrismaService (RbacModule), so there is no
 * token-in-handler raw-client path and no request-scope trap. The retention sweeper is the one
 * non-request-scoped consumer; it uses the RAW global PrismaClient scoping by organizationId (the
 * 008/033 sweeper precedent).
 *
 * The object-storage seam is a PRIVATE FilesystemObjectStorageAdapter bound HERE (the same env
 * key — RECORDING_ENC_KEY — reused under a DISTINCT clinical/<org>/<recordId>/v<seq> key
 * namespace, the 033 transcription.module.ts precedent EXACTLY — NOT RecordingModule's exported
 * binding). Reuses the AuditRecorder (AuditModule, the live 009 hash-chained store) and the
 * @OrgScoped + @RequirePermission('consent:read'/'consent:manage') pattern (RbacModule) — NO new
 * RBAC permission; the body read is default-deny at the SERVICE layer (author OR consent:manage,
 * INV-2) and AUDITED.
 *
 * The retention sweeper is gated by CLINICAL_RETENTION_SWEEP_ENABLED (tests invoke
 * sweepDueClinicalRecords() directly). A live S3 binding + 020/021 erasure integration are flagged
 * follow-ups behind the SAME port / by subjectKey.
 */
@Module({
  imports: [AuthModule, RbacModule, AuditModule],
  controllers: [ClinicalAdminController],
  providers: [
    ClinicalService,
    ClinicalScoringService,
    ClinicalRetentionSweeper,
    // The object store — a PRIVATE filesystem encrypt-at-rest binding (the 008 adapter class,
    // same env key; a DISTINCT clinical/<org>/<recordId>/v<seq> key namespace). NOT
    // RecordingModule's exported binding.
    { provide: OBJECT_STORAGE_PORT, useClass: FilesystemObjectStorageAdapter },
  ],
  exports: [ClinicalService, ClinicalRetentionSweeper],
})
export class ClinicalModule {}
