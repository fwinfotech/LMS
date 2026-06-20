import { Injectable } from '@nestjs/common';
import type {
  ErasureRouteInput,
  RetentionErasurePort,
} from '../consent/retention-erasure.port.js';
import { ErasureOrchestratorService } from './erasure-orchestrator.service.js';

/**
 * Feature 020 — the REAL `RetentionErasurePort` binding. ErasureModule repoints
 * `RETENTION_ERASURE_PORT` from the no-op `RecordOnlyErasureAdapter` to this, so
 * 012's `consent-admin.recordErasureRequest → routeErasure` now actually erases.
 * The port interface is UNCHANGED (Article XI/XIX) — only the binding moves.
 */
@Injectable()
export class OrchestratingErasureAdapter implements RetentionErasurePort {
  constructor(private readonly orchestrator: ErasureOrchestratorService) {}

  async routeErasure(input: ErasureRouteInput): Promise<void> {
    await this.orchestrator.execute({
      organizationId: input.organizationId,
      requestId: input.requestId,
      subjectKey: input.subjectKey,
      subjectType: input.subjectType,
      subjectAccountId: input.subjectAccountId,
      subjectGuestId: input.subjectGuestId,
      actorAccountId: input.actorAccountId,
      reason: input.reason,
      correlationId: input.correlationId,
    });
  }
}
