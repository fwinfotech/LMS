import { Global, Module } from '@nestjs/common';

import { RETENTION_ERASURE_PORT } from '../consent/retention-erasure.port.js';
import { ErasureOrchestratorService } from './erasure-orchestrator.service.js';
import { OrchestratingErasureAdapter } from './orchestrating-erasure.adapter.js';
import { SubjectErasureRegistry } from './subject-erasure.registry.js';

/**
 * Feature 020 — the Subject-Data Erasure engine (DPDP s.12 executor).
 *
 * @Global so the {@link SubjectErasureRegistry} + the `RETENTION_ERASURE_PORT`
 * binding are app-wide singletons: PII modules (accounts/guests/chat/…) inject the
 * registry and self-register their eraser WITHOUT importing this module, keeping the
 * import graph acyclic (ConsentModule→…, Files→Consent never loops back here). This
 * module imports nothing heavy — `PRISMA` and `AuditRecorder` are themselves @Global.
 *
 * It exports `RETENTION_ERASURE_PORT` bound to the orchestrating adapter, REPLACING
 * ConsentModule's no-op default so 012's erasure-request flow reaches a real executor.
 */
@Global()
@Module({
  providers: [
    SubjectErasureRegistry,
    ErasureOrchestratorService,
    OrchestratingErasureAdapter,
    { provide: RETENTION_ERASURE_PORT, useExisting: OrchestratingErasureAdapter },
  ],
  exports: [
    SubjectErasureRegistry,
    ErasureOrchestratorService,
    OrchestratingErasureAdapter,
    RETENTION_ERASURE_PORT,
  ],
})
export class ErasureModule {}
