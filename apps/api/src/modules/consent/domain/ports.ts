import type { StoreKey } from '../../data-rights-completeness/domain/personal-data-stores';
import type { LedgerEntry } from './consent-state';

export interface AppendConsentInput {
  readonly id: string;
  readonly tenantId: string;
  readonly subjectId: string;
  readonly purpose: string;
  readonly basis: string;
  readonly granted: boolean;
  readonly wordingVersion: string;
  readonly evidence: Readonly<Record<string, unknown>>;
}

/** Append-only consent ledger (Art. VI/II). Never updates or deletes; a change of mind is a new row. */
export interface ConsentLedgerPort {
  append(input: AppendConsentInput): Promise<void>;
  latest(tenantId: string, subjectId: string, purpose: string): Promise<LedgerEntry | null>;
  listForSubject(
    tenantId: string,
    subjectId: string,
  ): Promise<ReadonlyArray<LedgerEntry & { purpose: string }>>;
}

export interface PurposeRow {
  readonly key: string;
  readonly name: string;
  readonly description: string;
  readonly defaultBasis: string;
  readonly wordingVersion: string;
  readonly validityDays: number | null;
  readonly active: boolean;
}

export interface ConsentPurposeRepository {
  /** Idempotently seed the tenant's catalogue from DEFAULT_PURPOSES (FR-013). */
  ensureSeeded(tenantId: string): Promise<void>;
  list(tenantId: string): Promise<readonly PurposeRow[]>;
  findByKey(tenantId: string, key: string): Promise<PurposeRow | null>;
}

// 037 extends the lifecycle: exports gain `cancelled`/`dead`; erasures gain `held`/`dead`.
export type RequestStatus =
  | 'pending'
  | 'processing'
  | 'completed'
  | 'failed'
  | 'cancelled'
  | 'held'
  | 'dead';

export interface ExportRow {
  readonly id: string;
  readonly tenantId: string;
  readonly subjectId: string;
  readonly status: RequestStatus;
  readonly result: unknown;
  readonly error: string | null;
  readonly requestedAt: Date;
  readonly completedAt: Date | null;
}

export interface DataExportRepository {
  create(row: { id: string; tenantId: string; subjectId: string }): Promise<void>;
  findById(tenantId: string, id: string): Promise<ExportRow | null>;
  findInflightForSubject(tenantId: string, subjectId: string): Promise<ExportRow | null>;
  complete(tenantId: string, id: string, result: unknown, now: Date): Promise<void>;
  fail(tenantId: string, id: string, error: string, now: Date): Promise<void>;
  /** Erasure: scrub the cleartext snapshot from every export this subject produced (FR-008). */
  scrubForSubject(tenantId: string, subjectId: string): Promise<void>;
  /**
   * 037 (FR-015): cancel every in-flight (`pending`/`processing`) export for the subject so an erasure
   * never leaves a fresh cleartext copy. Returns the number of requests transitioned to `cancelled`.
   */
  cancelInflightForSubject(tenantId: string, subjectId: string, now: Date): Promise<number>;
  /** 037 (FR-007): route a request to the DLQ — observable to the requester as `dead`. */
  markDead(tenantId: string, id: string, error: string, now: Date): Promise<void>;
}

export interface ErasureRow {
  readonly id: string;
  readonly tenantId: string;
  readonly subjectId: string;
  readonly status: RequestStatus;
  readonly error: string | null;
  readonly heldAt: Date | null;
  readonly requestedAt: Date;
  readonly completedAt: Date | null;
}

export interface ErasureRepository {
  create(row: { id: string; tenantId: string; subjectId: string }): Promise<void>;
  findById(tenantId: string, id: string): Promise<ErasureRow | null>;
  /** The latest erasure request for a subject (any status) — erasure is once-per-subject. */
  findLatestForSubject(tenantId: string, subjectId: string): Promise<ErasureRow | null>;
  complete(tenantId: string, id: string, now: Date): Promise<void>;
  fail(tenantId: string, id: string, error: string, now: Date): Promise<void>;
  /** 037 (FR-010): suspend the request under an active legal hold; records `heldAt`. Never enqueued. */
  markHeld(tenantId: string, id: string, now: Date): Promise<void>;
  /** 037 (FR-007): route a request to the DLQ — observable to the requester as `dead`. */
  markDead(tenantId: string, id: string, error: string, now: Date): Promise<void>;
  /** 037: the active `held` erasure for a subject (used to resume on lift). */
  findHeldForSubject(tenantId: string, subjectId: string): Promise<ErasureRow | null>;
  /**
   * 037 (FR-011): resume a `held` erasure — set it back to `pending`, clear `heldAt`, and re-emit
   * `data_rights.erasure_requested` so the worker re-drives fulfilment without a new subject request.
   */
  resume(tenantId: string, id: string): Promise<void>;
  /** 037 (FR-016): held erasures whose `heldAt` is older than the cutoff, for the escalation sweep. */
  findHeldOlderThan(cutoff: Date, limit: number): Promise<ErasureRow[]>;
}

/**
 * Per-subject key registry realizing crypto-shredding (Art. VI). Destroying the key renders any data
 * encrypted under it permanently unrecoverable — the erasure primitive that coexists with append-only.
 */
export interface CryptoShredPort {
  ensureKey(tenantId: string, subjectId: string): Promise<void>;
  destroyKey(tenantId: string, subjectId: string, now: Date): Promise<void>;
  isErased(tenantId: string, subjectId: string): Promise<boolean>;
}

export interface SubjectData {
  readonly source: string;
  readonly data: unknown;
}

/** A feature contributes a slice of a subject's personal data to an export (FR-007). */
export interface SubjectDataProvider {
  /** Maps this registration to a PERSONAL_DATA_STORES manifest entry for the completeness gate (037). */
  storeKey(): StoreKey;
  collect(tenantId: string, subjectId: string): Promise<SubjectData>;
}

/** A feature renders a subject's personal data unrecoverable on erasure (FR-008). */
export interface SubjectDataEraser {
  /** Maps this registration to a PERSONAL_DATA_STORES manifest entry for the completeness gate (037). */
  storeKey(): StoreKey;
  erase(tenantId: string, subjectId: string, now: Date): Promise<void>;
}
