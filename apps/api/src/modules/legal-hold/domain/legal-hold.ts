import { DomainError } from '@repo/shared-kernel';

/**
 * A legal/litigation hold on a subject (037, FR-010/016). It blocks erasure while active and is lifted
 * only by an org-scoped compliance/legal authority — it never auto-expires. A hold is *active* while
 * `liftedAt` is null; once lifted it stays a permanent record (who placed/lifted it and when).
 */
export interface LegalHoldRow {
  readonly id: string;
  readonly tenantId: string;
  readonly subjectId: string;
  readonly reason: string;
  readonly placedById: string;
  readonly placedAt: Date;
  readonly liftedById: string | null;
  readonly liftedAt: Date | null;
}

export type HoldState = 'active' | 'lifted';

/** A hold is active while it has not been explicitly lifted (no auto-expiry — FR-016). */
export const holdState = (row: Pick<LegalHoldRow, 'liftedAt'>): HoldState =>
  row.liftedAt === null ? 'active' : 'lifted';

export const isActive = (row: Pick<LegalHoldRow, 'liftedAt'>): boolean =>
  holdState(row) === 'active';

/**
 * Only an org-scoped compliance/legal authority may place or lift a hold (037, FR-016). 403. Extends
 * `DomainError` directly so the stable literal `code` is overridden cleanly (same 403 mapping as any
 * `forbidden` error) — mirrors 035's `EntitlementUnavailableError`.
 */
export class LegalHoldForbiddenError extends DomainError {
  readonly kind = 'forbidden' as const;
  readonly code = 'LEGAL_HOLD_FORBIDDEN' as const;

  constructor() {
    super('Placing or lifting a legal hold requires org-scoped compliance authority.');
  }
}

/**
 * An active hold already exists for this subject (037). 409. Extends `DomainError` directly (rather than
 * `ConflictError`) so it can carry its own stable `code` literal — the shared subclass fixes `code` to a
 * concrete string, so a sub-subclass cannot redeclare it (TS2416). The 409 mapping is unchanged via
 * `kind: 'conflict'`. Same pattern as 035/036's custom errors.
 */
export class LegalHoldAlreadyActiveError extends DomainError {
  readonly kind = 'conflict' as const;
  readonly code = 'LEGAL_HOLD_ALREADY_ACTIVE' as const;

  constructor() {
    super('An active legal hold already exists for this subject.');
  }
}

/** The hold targeted for lifting is already lifted (037). 409 via `kind: 'conflict'`. */
export class LegalHoldNotActiveError extends DomainError {
  readonly kind = 'conflict' as const;
  readonly code = 'LEGAL_HOLD_NOT_ACTIVE' as const;

  constructor() {
    super('This legal hold has already been lifted.');
  }
}

/** No such hold in this organization (037). 404 via `kind: 'not_found'`. */
export class LegalHoldNotFoundError extends DomainError {
  readonly kind = 'not_found' as const;
  readonly code = 'LEGAL_HOLD_NOT_FOUND' as const;

  constructor() {
    super('Legal hold not found.');
  }
}

export interface PlaceHoldInput {
  readonly id: string;
  readonly tenantId: string;
  readonly subjectId: string;
  readonly reason: string;
  readonly placedById: string;
  readonly placedAt: Date;
}

export interface ListHoldsFilter {
  readonly subjectId?: string;
  readonly active?: boolean;
  readonly page: number;
  readonly pageSize: number;
}

export interface PagedHolds {
  readonly items: ReadonlyArray<LegalHoldRow>;
  readonly total: number;
  readonly page: number;
  readonly pageSize: number;
}

/**
 * Port for the legal-hold store (037). Place persists + emits `LegalHoldPlaced`; lift sets the lifted
 * fields + emits `LegalHoldLifted`. `findActiveForSubject` backs the erasure-time active-hold check.
 */
export interface LegalHoldPort {
  /** Persist a new active hold; rejects a second active hold for the subject via the partial unique. */
  place(input: PlaceHoldInput): Promise<LegalHoldRow>;
  findById(tenantId: string, id: string): Promise<LegalHoldRow | null>;
  /** The single active hold for a subject, if any (used by erasure to suspend). */
  findActiveForSubject(tenantId: string, subjectId: string): Promise<LegalHoldRow | null>;
  /** Lift an active hold; returns the lifted row. Caller has already checked it is active. */
  lift(tenantId: string, id: string, liftedById: string, liftedAt: Date): Promise<LegalHoldRow>;
  list(tenantId: string, filter: ListHoldsFilter): Promise<PagedHolds>;
}
