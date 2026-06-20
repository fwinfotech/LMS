/**
 * Domain error taxonomy (Art. IX). The HTTP filter in the API platform maps each `code`
 * to its `httpStatus`. Application/domain code throws these; presentation never invents
 * status codes.
 */
export type ErrorCode =
  | 'VALIDATION_FAILED'
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'CONSENT_REQUIRED'
  | 'NOT_FOUND'
  | 'CONFLICT'
  | 'INVALID_STATE_TRANSITION'
  | 'RATE_LIMITED'
  | 'QUOTA_EXCEEDED'
  | 'PARSE_ERROR'
  | 'STORAGE_UNAVAILABLE'
  | 'INTERNAL';

export abstract class DomainError extends Error {
  abstract readonly code: ErrorCode;
  abstract readonly httpStatus: number;
  readonly details: Record<string, unknown> | undefined;

  constructor(message: string, details?: Record<string, unknown>) {
    super(message);
    this.name = new.target.name;
    this.details = details;
  }
}

export class ValidationFailedError extends DomainError {
  readonly code = 'VALIDATION_FAILED';
  readonly httpStatus = 422;
}

export class UnauthorizedError extends DomainError {
  readonly code = 'UNAUTHORIZED';
  readonly httpStatus = 401;
}

export class ForbiddenError extends DomainError {
  readonly code = 'FORBIDDEN';
  readonly httpStatus = 403;
}

export class ConsentRequiredError extends DomainError {
  readonly code = 'CONSENT_REQUIRED';
  readonly httpStatus = 403;
}

export class NotFoundError extends DomainError {
  readonly code = 'NOT_FOUND';
  readonly httpStatus = 404;
}

export class ConflictError extends DomainError {
  readonly code = 'CONFLICT';
  readonly httpStatus = 409;
}

export class InvalidStateTransitionError extends DomainError {
  readonly code = 'INVALID_STATE_TRANSITION';
  readonly httpStatus = 409;
}

export class RateLimitedError extends DomainError {
  readonly code = 'RATE_LIMITED';
  readonly httpStatus = 429;
}

export class QuotaExceededError extends DomainError {
  readonly code = 'QUOTA_EXCEEDED';
  readonly httpStatus = 429;
}

/**
 * A foreseeable object-storage outage (058, FR-015, edge case "Storage backend unavailable"). A typed
 * 503 with a machine-readable code so a presign/finalize/download against an unreachable store is never
 * a 500, and the caller can retry. Distinct from INTERNAL (an unexpected bug).
 */
export class StorageUnavailableError extends DomainError {
  readonly code = 'STORAGE_UNAVAILABLE';
  readonly httpStatus = 503;
}

/** Parser/query errors carry a precise position so the API never 500s on bad input (§6.1). */
export class ParseError extends DomainError {
  readonly code = 'PARSE_ERROR';
  readonly httpStatus = 422;
  readonly line: number;
  readonly column: number;

  constructor(message: string, line: number, column: number) {
    super(message, { line, column });
    this.line = line;
    this.column = column;
  }
}

export function isDomainError(err: unknown): err is DomainError {
  return err instanceof DomainError;
}
