import { Injectable, Logger } from '@nestjs/common';

/** A data-principal erasure request routed to the retention/erasure executor (014/010). */
export interface ErasureRouteInput {
  readonly organizationId: string;
  readonly subjectKey: string;
  readonly subjectType: 'ACCOUNT' | 'GUEST';
  readonly subjectAccountId: string | null;
  readonly subjectGuestId: string | null;
  readonly reason: string | null;
  readonly correlationId: string;
}

export interface RetentionErasurePort {
  /** Record + route an erasure request. The safe default executes NOTHING. */
  routeErasure(input: ErasureRouteInput): Promise<void>;
}

export const RETENTION_ERASURE_PORT = Symbol('RETENTION_ERASURE_PORT');

/**
 * T056 — the 014/010-seam safe default (research R9). Records the erasure request was
 * routed (structured log, PII-free) and executes NOTHING — this feature NEVER force-deletes
 * artifacts; the server-authoritative deletion is owned by retention/scheduling (014/010),
 * which repoints this seam to the real executor. The request + its routing are the audited
 * acts here (the consent.erasure_requested event is emitted by the caller).
 */
@Injectable()
export class RecordOnlyErasureAdapter implements RetentionErasurePort {
  private readonly logger = new Logger(RecordOnlyErasureAdapter.name);

  async routeErasure(input: ErasureRouteInput): Promise<void> {
    // PII-free: log the subjectKey (pseudonymous) + correlation only — never names.
    this.logger.log(
      `erasure request routed to retention seam (no-op): org=${input.organizationId} subject=${input.subjectKey} corr=${input.correlationId}`,
    );
  }
}
