import { Injectable } from '@nestjs/common';

import { AuditTimelineService } from '../audit/audit-timeline.service.js';
import type { SessionTimelineResponseDto } from '../audit/dto/audit-events.dto.js';
import { pageLimit } from '../common/pagination.js';
import type { OperationalHealthDto } from './dto/diagnostics.dto.js';
import { ServiceHealthReader } from './service-health.reader.js';

/**
 * T037 — the support-diagnostics service (US3; FR-016…FR-019). Composes existing 009
 * building blocks (adds NO table):
 *  - `health()` returns the {@link ServiceHealthReader} output (operational health, no
 *    content, no secrets).
 *  - `timeline()` DELEGATES to the existing 009 `AuditTimelineService.forSession`,
 *    passing the `'support'` redaction profile UNCONDITIONALLY — the diagnostics surface
 *    FORCES SUPPORT regardless of the caller's role, so a support request only ever
 *    redacts MORE. Bodies/files/media are stripped at serialization via the existing
 *    `redactEventForViewer` (a foreign session → 404 by the tenant client). The timeline
 *    + the redaction are REUSED, never re-implemented (crafted-request-proof).
 */
@Injectable()
export class DiagnosticsService {
  constructor(
    private readonly health_: ServiceHealthReader,
    private readonly timeline_: AuditTimelineService,
  ) {}

  /** Operational health — composed component statuses; no content (FR-016/FR-018). */
  async health(): Promise<OperationalHealthDto> {
    return this.health_.read();
  }

  /** The session timeline with the SUPPORT profile FORCED (content stripped, FR-017). */
  async timeline(
    sessionRef: string,
    options: { limit?: number | undefined; cursor?: string | undefined },
  ): Promise<SessionTimelineResponseDto> {
    return this.timeline_.forSession(
      sessionRef,
      { limit: pageLimit(options.limit), cursor: options.cursor },
      'support',
    );
  }
}
