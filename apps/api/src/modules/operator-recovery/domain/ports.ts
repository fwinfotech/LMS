import type {
  DeadLetterEntry,
  ParkedDelivery,
  RecoverableRequest,
  RecoverySourceKind,
  ResolutionKind,
} from './recovery';

/** A persisted operator-authority grant (053). Active while `revokedAt` is null (fail-closed). */
export interface OperatorGrantRow {
  readonly id: string;
  readonly tenantId: string;
  readonly accountId: string;
  readonly grantedBy: string;
  readonly grantedAt: Date;
  readonly revokedAt: Date | null;
}

export interface PlaceGrantInput {
  readonly id: string;
  readonly tenantId: string;
  readonly accountId: string;
  readonly grantedBy: string;
  readonly grantedAt: Date;
}

/** Store for the explicit platform-operator authority (FR-014). Tenant-scoped on every method. */
export interface OperatorGrantRepository {
  /** Persist a new live grant; rejects a second live grant for the account (`@@unique`). */
  grant(input: PlaceGrantInput): Promise<OperatorGrantRow>;
  /** The single live (non-revoked) grant for an account, if any — backs `canOperateRecovery`. */
  findLiveGrant(tenantId: string, accountId: string): Promise<OperatorGrantRow | null>;
  findById(tenantId: string, id: string): Promise<OperatorGrantRow | null>;
  /** Soft-revoke a live grant; returns the revoked row. */
  revoke(tenantId: string, id: string, revokedAt: Date): Promise<OperatorGrantRow>;
  listActive(tenantId: string): Promise<readonly OperatorGrantRow[]>;
}

export interface RecoveryResolutionRow {
  readonly id: string;
  readonly tenantId: string;
  readonly sourceKind: RecoverySourceKind;
  readonly sourceId: string;
  readonly resolution: ResolutionKind;
  readonly reasonCode: string;
  readonly resolvedBy: string;
  readonly resolvedAt: Date;
}

export interface RecordResolutionInput {
  readonly id: string;
  readonly tenantId: string;
  readonly sourceKind: RecoverySourceKind;
  readonly sourceId: string;
  readonly resolution: ResolutionKind;
  readonly reasonCode: string;
  readonly resolvedBy: string;
  readonly resolvedAt: Date;
}

/** Store for terminal resolutions (FR-013/015). Retained, never deleted; one per parked row. */
export interface RecoveryResolutionRepository {
  /** Record (idempotently) the terminal resolution for a parked row. Returns the row. */
  record(input: RecordResolutionInput): Promise<RecoveryResolutionRow>;
  find(
    tenantId: string,
    sourceKind: RecoverySourceKind,
    sourceId: string,
  ): Promise<RecoveryResolutionRow | null>;
  /** The set of resolved source ids for a kind (used to flag/exclude entries in list reads). */
  resolvedIds(tenantId: string, sourceKind: RecoverySourceKind): Promise<readonly string[]>;
}

export interface PageParams {
  readonly cursor?: string;
  readonly limit: number;
}

export interface Page<T> {
  readonly items: readonly T[];
  readonly nextCursor: string | null;
}

/** Read-through over `OutboxEvent` rows `status='dead'` (FR-001). Tenant-filtered. */
export interface DeadLetterSource {
  list(
    tenantId: string,
    params: PageParams,
    opts: { resolved: boolean },
  ): Promise<Page<DeadLetterEntry>>;
  /** A single dead row by id within the tenant (for replay), or null. */
  findDeadById(
    tenantId: string,
    id: string,
  ): Promise<{ id: string; aggregateType: string; aggregateId: string } | null>;
}

/** Read-through over `WebhookDelivery` rows `status='dead'` (FR-005). Never exposes payload/signature. */
export interface ParkedDeliverySource {
  list(
    tenantId: string,
    params: PageParams,
    opts: { endpointId?: string },
  ): Promise<Page<ParkedDelivery>>;
  findDeadById(tenantId: string, id: string): Promise<{ id: string; endpointId: string } | null>;
}

/** Read-through over export/erasure requests with mapped state (FR-008). */
export interface RecoverableRequestSource {
  list(
    tenantId: string,
    params: PageParams,
    opts: { kind?: 'export' | 'erasure'; state?: string },
  ): Promise<Page<RecoverableRequest>>;
  /** A request by id, returning its kind + raw status (for the retry guard), or null. */
  findById(
    tenantId: string,
    id: string,
  ): Promise<{ id: string; kind: 'export' | 'erasure'; subjectId: string; status: string } | null>;
}

/**
 * The replay/re-send path back onto the EXISTING dispatch/drain (no new queue, Art. VII/XIV). Replay
 * resets the dead outbox row to `pending`/due-now so `OutboxDispatcher` redelivers it (effectively-once
 * via the subscriber's `runOnce`). Re-send resets the dead webhook delivery to `pending` with
 * `nextAttemptAt` offset by the per-destination pace so `IntegrationsService.deliverDue` drains it,
 * preserving the stored payload + signature verbatim.
 */
export interface ReplayResendPort {
  /** Reset a dead outbox row to pending/due-now within the tenant. Returns true if a row changed. */
  resetDeadEvent(tenantId: string, id: string): Promise<boolean>;
  /** Reset a dead webhook delivery to pending with `nextAttemptAt = now + offsetMs`, preserving
   *  payload + signature. Returns true if a row changed. */
  resetDeadDelivery(tenantId: string, id: string, offsetMs: number): Promise<boolean>;
}

/**
 * Inline resume of a set-aside export/erasure request through the idempotent 037 executors (FR-009).
 * Completes exactly once — no second copy, no partial re-erase. Implemented over `ExportFulfiller`/
 * `ErasureExecutor`.
 */
export interface RequestRetryPort {
  retry(tenantId: string, kind: 'export' | 'erasure', requestId: string): Promise<void>;
}

/** Operator-tunable safety knobs (FR-016). Bound from config so the use-case service stays infra-free. */
export interface RecoveryConfig {
  readonly bulkMax: number;
  readonly resendRate: number;
}
