import { RecoveryValidationError } from './errors';

/**
 * Pure domain primitives for the operator recovery console (053). No framework, DB, or HTTP here —
 * these are the testable rules the application layer composes.
 */

/** The kinds of parked source a resolution can pin to (FR-013). */
export type RecoverySourceKind =
  | 'outbox_event'
  | 'webhook_delivery'
  | 'export_request'
  | 'erasure_request';

export type ResolutionKind = 'unresolvable' | 'dismissed';

/**
 * Bulk safety ceiling guard (FR-016). `assertWithinCeiling` refuses a bulk action whose item count
 * exceeds the configured maximum BEFORE any work is done — over-ceiling is a validation refusal, never a
 * partial best-effort. The ceiling is never absent (config defaults it to 100).
 */
export const BulkCeiling = {
  assertWithinCeiling(n: number, max: number): void {
    if (n < 1) {
      throw new RecoveryValidationError('A bulk action requires at least one id.');
    }
    if (n > max) {
      throw new RecoveryValidationError(
        `A bulk action may not exceed the safety ceiling of ${max} (received ${n}).`,
      );
    }
  },
} as const;

/**
 * Per-destination re-send pacing (FR-007/016). `intervalMs` is the gap between consecutive re-sends to
 * the same destination so a re-drive never floods a partner; at the default 5/s this is 200ms.
 */
export const ResendPace = {
  intervalMs(ratePerSecond: number): number {
    if (ratePerSecond <= 0) {
      throw new RecoveryValidationError('Re-send rate must be positive.');
    }
    return Math.floor(1000 / ratePerSecond);
  },
} as const;

/** Derived "how long it has been parked" (FR-001/005), in whole milliseconds, clamped at zero. */
export const ParkedAge = {
  of(now: Date, since: Date): number {
    return Math.max(0, now.getTime() - since.getTime());
  },
} as const;

// ── Read models (FR-001/005/008) ────────────────────────────────────────────────────────────────────

/** A dead-letter event/job parked after exhausting its retries (FR-001). */
export interface DeadLetterEntry {
  readonly id: string;
  readonly kind: 'event' | 'job';
  readonly type: string;
  readonly aggregateRef: string;
  readonly attempts: number;
  readonly lastError: string | null;
  readonly parkedSince: string; // ISO
  readonly unresolvable: boolean;
}

/** A parked outbound webhook delivery (FR-005). Payload/signature are deliberately ABSENT — they ride
 *  untouched on re-send and must never surface in a read model (FR-006/007, SC-003). */
export interface ParkedDelivery {
  readonly id: string;
  readonly endpointId: string;
  readonly eventType: string;
  readonly attempts: number;
  readonly lastError: string | null;
  readonly parkedSince: string; // ISO
}

export type RecoverableRequestState = 'in_progress' | 'complete' | 'held' | 'set_aside';

/** A data-subject export/erasure request with its mapped operator-facing state (FR-008). */
export interface RecoverableRequest {
  readonly id: string;
  readonly kind: 'export' | 'erasure';
  readonly subjectId: string;
  readonly state: RecoverableRequestState;
  readonly requestedAt: string; // ISO
  readonly completedAt: string | null;
}

/** Per-item outcome of a bulk action (FR-004, SC-008). */
export interface BulkOutcome {
  readonly id: string;
  readonly outcome: 'requeued' | 'resent' | 'refused' | 'failed';
  readonly reasonCode?: string;
}

/**
 * Map a raw source status to the operator-facing recoverable-request state (FR-008). Exhaustive over the
 * documented request vocabulary; an unknown status maps to `set_aside` (fail-visible, never hidden).
 */
export const mapRequestState = (status: string): RecoverableRequestState => {
  switch (status) {
    case 'pending':
    case 'processing':
      return 'in_progress';
    case 'completed':
      return 'complete';
    case 'held':
      return 'held';
    case 'failed':
    case 'cancelled':
    case 'dead':
      return 'set_aside';
    default:
      return 'set_aside';
  }
};

/** A request is retryable only when it has been set aside after failure (FR-009). `complete`/`held`/
 *  in-flight are NOT retryable — the console refuses with 409. */
export const isRetryableRequestState = (status: string): boolean =>
  mapRequestState(status) === 'set_aside';
