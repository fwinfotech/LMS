import { DomainError, type ErrorCode } from '@repo/novaflow-shared-kernel';

/**
 * Share-resolution machine-readable reasons (055 FR-005/FR-031). The canonical {@link ErrorCode} set
 * in shared-kernel is intentionally small and stable, so these epic-specific distinctions are carried
 * as a `reason` in the error `details` (the same pattern the schedule routes use for DEPENDENCY_CYCLE)
 * while the top-level `code` stays one of the canonical, HTTP-mapped codes. The public web surface maps
 * the `reason` to a clear rendered message — never a blank screen, never a 500.
 *
 * IMPORTANT (FR-028): NOT_FOUND / REVOKED / EXPIRED all surface as a 404 NOT_FOUND at the HTTP boundary
 * so an enumerator cannot distinguish "never valid" from "revoked/expired" in a way that aids guessing.
 * The precise `reason` is included for the LEGITIMATE holder's UI message, not as an enumeration oracle:
 * a holder who already has the token learns why it stopped working; a guesser only ever sees 404.
 */
export type ShareResolveReason = 'SHARE_NOT_FOUND' | 'SHARE_REVOKED' | 'SHARE_EXPIRED';

/** A failed token resolution. Mapped to a 404 so revoked/expired/unknown are indistinguishable. */
export class ShareResolveError extends DomainError {
  readonly code: ErrorCode = 'NOT_FOUND';
  readonly httpStatus = 404;
  readonly reason: ShareResolveReason;

  constructor(reason: ShareResolveReason, message: string) {
    super(message, { reason });
    this.reason = reason;
  }
}

/** An action attempted outside a share/guest scope (055 FR-013). Mapped to 403. */
export class OutOfScopeError extends DomainError {
  readonly code: ErrorCode = 'FORBIDDEN';
  readonly httpStatus = 403;
  constructor(message = 'This action is outside the share scope') {
    super(message, { reason: 'OUT_OF_SCOPE' });
  }
}

/** A submission to an unpublished/closed intake form (055 FR-023). Mapped to 422. */
export class IntakeClosedError extends DomainError {
  readonly code: ErrorCode = 'VALIDATION_FAILED';
  readonly httpStatus = 422;
  constructor(message = 'This intake form is closed') {
    super(message, { reason: 'INTAKE_CLOSED' });
  }
}
