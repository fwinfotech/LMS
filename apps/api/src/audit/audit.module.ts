import { Global, Module } from '@nestjs/common';
import { AuditChainService } from './audit-chain.service.js';
import { AuditEnricher } from './audit-enricher.service.js';
import { AuditEventsController } from './audit-events.controller.js';
import { AuditEventsRepository } from './audit-events.repository.js';
import { AuditRecorder } from './audit-recorder.service.js';
import {
  AUDIT_RETENTION_PORT,
  RetainAuditRetentionAdapter,
} from './audit-retention.port.js';
import { AuditTimelineController } from './audit-timeline.controller.js';
import { AuditTimelineService } from './audit-timeline.service.js';
import { AuditVerifyController } from './audit-verify.controller.js';
import { EvidencePackController } from './evidence-pack.controller.js';
import { EvidencePackService } from './evidence-pack.service.js';

/**
 * AuditModule — the single hardened audit backbone (Article XIV; feature 009).
 * Global so guards and every feature module can emit events through the
 * unchanged `AuditRecorder` without import ceremony. The store is upgraded IN
 * PLACE (hash chain + DB-enforced append-only) — there is exactly ONE audit
 * store; no parallel module. The write side stays interface-only (no
 * POST/PATCH/DELETE under /audit/**), which makes Auditor read-onlyness
 * structural (FR-024).
 */
@Global()
@Module({
  controllers: [
    AuditEventsController,
    AuditVerifyController,
    AuditTimelineController,
    EvidencePackController,
  ],
  providers: [
    AuditEventsRepository,
    AuditRecorder,
    AuditEnricher,
    AuditChainService,
    AuditTimelineService,
    EvidencePackService,
    { provide: AUDIT_RETENTION_PORT, useClass: RetainAuditRetentionAdapter },
  ],
  exports: [AuditEventsRepository, AuditRecorder, AuditChainService],
})
export class AuditModule {}
