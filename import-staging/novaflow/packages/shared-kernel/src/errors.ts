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
  // 060 monetization & ecosystem (FR-012/045, SC-013). Distinct, machine-readable codes so a plan
  // denial is not confused with a role denial, a forged signature is not a 500, a blocked egress host
  // is typed, and an exhausted numeric limit reports current-vs-limit.
  | 'ENTITLEMENT_DENIED'
  | 'LIMIT_REACHED'
  | 'SIGNATURE_INVALID'
  | 'EGRESS_DENIED'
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

/**
 * 060 (FR-012, SC-003): a plan-gated action denied because the workspace's PLAN does not grant the
 * entitlement (a boolean feature flag is off). Distinct from {@link ForbiddenError} (a ROLE denial)
 * so the client can tell "upgrade your plan" from "you lack permission". 403.
 */
export class EntitlementDeniedError extends DomainError {
  readonly code = 'ENTITLEMENT_DENIED';
  readonly httpStatus = 403;
}

/**
 * 060 (FR-012, SC-003): a numeric plan limit is exhausted (e.g. max_webhook_endpoints reached). The
 * details carry `{ limit, current }` so the UI can report consumption-vs-limit. 403.
 */
export class LimitReachedError extends DomainError {
  readonly code = 'LIMIT_REACHED';
  readonly httpStatus = 403;
}

/**
 * 060 (FR-003, SC-002/SC-013): an inbound provider event / outbound payload whose cryptographic
 * signature does not verify. NEVER a 500 — a forged/unsigned event is a typed 400 that changes no
 * state.
 */
export class SignatureInvalidError extends DomainError {
  readonly code = 'SIGNATURE_INVALID';
  readonly httpStatus = 400;
}

/**
 * 060 (FR-023/031/039, SC-007/SC-010): an outbound call to a host outside the deny-by-default egress
 * allow-list (including a private/loopback/link-local SSRF target). 403; no network call leaves.
 */
export class EgressDeniedError extends DomainError {
  readonly code = 'EGRESS_DENIED';
  readonly httpStatus = 403;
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
