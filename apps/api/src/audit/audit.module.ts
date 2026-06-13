import { Global, Module } from '@nestjs/common';
import { AuditRetentionAdapter } from '../admin/retention/audit-retention.adapter.js';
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
    // Feature 014 (T029) — AUDIT_RETENTION_PORT is repointed from the retain-only default
    // to the org-backed AuditRetentionAdapter (the org value flows; the no-row/RETAIN path
    // stays the retain default). The adapter needs only PRISMA + the retain fallback (NOT
    // AuditRecorder), so binding it HERE keeps the import graph acyclic (AdminRetentionModule
    // would otherwise import AuditModule and AuditModule import it back). 009 is UNCHANGED.
    RetainAuditRetentionAdapter,
    AuditRetentionAdapter,
    { provide: AUDIT_RETENTION_PORT, useExisting: AuditRetentionAdapter },
  ],
  // Feature 014 — AuditTimelineService is exported so the AdminModule diagnostics
  // surface can COMPOSE the existing 009 session timeline (forcing the SUPPORT
  // redaction profile) without re-implementing it.
  exports: [
    AuditEventsRepository,
    AuditRecorder,
    AuditChainService,
    AuditTimelineService,
    // Feature 014 — AuditEnricher is exported so the AdminModule dashboard can render
    // the recent-activity slice as the redaction-aware AuditEventViewDto (reusing the
    // 009 explorer's enrich+redact pipeline, never a copy of the event store).
    AuditEnricher,
  ],
})
export class AuditModule {}
