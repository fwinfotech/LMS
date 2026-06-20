import { DomainError, type DomainErrorKind } from '@repo/shared-kernel';

/** Actor is not the course owner / not authorized to import or place (052, FR-001). → 403 */
export class PackageForbiddenError extends DomainError {
  readonly kind: DomainErrorKind = 'forbidden';
  readonly code = 'PACKAGE_FORBIDDEN';
  constructor(message = 'Not permitted to manage this package') {
    super(message);
  }
}

/** No such package in this org (052). → 404 */
export class PackageNotFoundError extends DomainError {
  readonly kind: DomainErrorKind = 'not_found';
  readonly code = 'PACKAGE_NOT_FOUND';
  constructor(message = 'Content package not found') {
    super(message);
  }
}

/** A package is not playable (not `ready` or its asset is not `available`) (052, FR-003/004/005). → 404 */
export class PackageNotPlayableError extends DomainError {
  readonly kind: DomainErrorKind = 'not_found';
  readonly code = 'PACKAGE_NOT_PLAYABLE';
  constructor(message = 'Package is not yet playable') {
    super(message);
  }
}

/** `(issuer, clientId)` already registered for this org (052, FR-010). → 409 */
export class ToolAlreadyRegisteredError extends DomainError {
  readonly kind: DomainErrorKind = 'conflict';
  readonly code = 'TOOL_ALREADY_REGISTERED';
  constructor(message = 'Tool already registered for this organization') {
    super(message);
  }
}

/** A runtime commit was attempted for a closed/rejected package's session (052). → 409 */
export class SessionNotWritableError extends DomainError {
  readonly kind: DomainErrorKind = 'conflict';
  readonly code = 'SESSION_NOT_WRITABLE';
  constructor(message = 'Session is not writable') {
    super(message);
  }
}

/** A returned score could not be matched to a real, authenticated launch (052, FR-013/014). → 403 */
export class ScoreUnauthenticatedError extends DomainError {
  readonly kind: DomainErrorKind = 'forbidden';
  readonly code = 'SCORE_UNAUTHENTICATED';
  constructor(message = 'Score not associated with an authenticated launch') {
    super(message);
  }
}

/** A returned score targets an activity not bound to exactly one gradebook item (052, FR-016). → 409 */
export class ScoreUnboundError extends DomainError {
  readonly kind: DomainErrorKind = 'conflict';
  readonly code = 'SCORE_UNBOUND';
  constructor(message = 'Activity is not bound to a gradebook item; score rejected (fail-closed)') {
    super(message);
  }
}

/** A launch failed identity / `state` / `nonce` validation (052, FR-014). → 403 */
export class LaunchRejectedError extends DomainError {
  readonly kind: DomainErrorKind = 'forbidden';
  readonly code = 'LAUNCH_REJECTED';
  constructor(message = 'Launch rejected: failed identity or replay validation') {
    super(message);
  }
}
