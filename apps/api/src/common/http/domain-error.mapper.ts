import type { DomainError } from '@repo/shared-kernel';
import { type DomainErrorKind, type ErrorBody, isDomainError } from '@repo/shared-kernel';

/** Maps a domain error `kind` to an HTTP status (Art. X). The domain never knows HTTP. */
const KIND_TO_STATUS: Record<DomainErrorKind, number> = {
  validation_failed: 422,
  unauthorized: 401,
  forbidden: 403,
  consent_required: 403,
  not_found: 404,
  conflict: 409,
  invalid_state_transition: 409,
  rate_limited: 429,
  internal: 500,
};

export interface MappedError {
  readonly status: number;
  readonly body: ErrorBody;
}

const body = (
  code: string,
  message: string,
  correlationId: string,
  details?: ErrorBody['error']['details'],
): ErrorBody => ({
  error:
    details && details.length > 0
      ? { code, message, correlationId, details }
      : { code, message, correlationId },
});

export const mapDomainError = (error: DomainError, correlationId: string): MappedError => ({
  status: KIND_TO_STATUS[error.kind],
  body: body(error.code, error.message, correlationId, error.details),
});

/** Anything not a DomainError/HttpException is a sanitized 500 — never leak internals (Art. X). */
export const mapUnknownError = (correlationId: string): MappedError => ({
  status: 500,
  body: body('INTERNAL', 'An unexpected error occurred.', correlationId),
});

export const mapHttpStatus = (
  status: number,
  message: string,
  correlationId: string,
): MappedError => ({
  status,
  body: body(`HTTP_${status}`, message, correlationId),
});

export { isDomainError };
